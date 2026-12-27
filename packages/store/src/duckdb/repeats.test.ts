// @layer module. Rule v2's vanish candidates over a migrated state file and archived searches through real DuckDB.
import { describe, expect, it } from 'vitest';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { wrapReadConnection } from '../read-conn.ts';
import { openDuckDb } from './open.ts';
import { createRepeats, loadSearches, repeatCandidates, type ArchivedSearch } from './repeats.ts';
import { loadSnapshotRows } from './snapshot-rows.ts';

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined } as const;
const clocks = {
  nowMs: () => 0,
  monoMs: () => 0,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: () => () => undefined,
} as const;
const GAP = { minGapMs: 100, maxGapMs: 1000 } as const;

type CheckIn = {
  readonly ts: number;
  readonly query?: string | null;
  readonly body?: string | null;
  readonly league?: string;
  readonly status?: string;
  readonly rulesV?: number;
};

const candidates = async (
  checks: readonly CheckIn[],
  searches: readonly ArchivedSearch[],
): Promise<Awaited<ReturnType<typeof repeatCandidates>>> => {
  const raw = fullSchemaDb();
  const opened = await openDuckDb({ tempDir: 'unused-no-spill' });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  const db = opened.value;
  try {
    const insert = raw.prepare(
      `INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, category, status, answer_v, rules_v, answer, league, searches, fetches)
       VALUES (?, 'run', 'panel', 'h', 'Rarity: Rare', 'Rings', ?, 1, ?, ?, ?, 1, 1)`,
    );
    for (const c of checks) {
      const answer = {
        price: { amount: 3, currency: 'chaos' },
        band: { low: 40, high: 60 },
        rates: { divine: 150, exalted: 1.5 },
        modVector: [],
        queryId: c.query === undefined ? 'q1' : c.query,
        queryBody: c.body === undefined ? 'cheapest' : c.body,
        listings: [
          { id: 'a', chaos: 40, amount: 40 },
          { id: 'b', chaos: null, amount: null },
        ],
        outliers: [{ id: 'c', chaos: 3, amount: 3 }],
      };
      insert.run(c.ts, c.status ?? 'ok', c.rulesV ?? 2, JSON.stringify(answer), c.league ?? 'Dawn');
    }
    const conn = wrapReadConnection(raw, clocks, silent);
    await loadSnapshotRows({ conn, db, league: 'Dawn' });
    await createRepeats({ conn, db, league: 'Dawn' });
    await loadSearches(db, searches);
    return await repeatCandidates(db, GAP);
  } finally {
    raw.close();
    db.close();
  }
};

const search = (ts: number, over: Partial<ArchivedSearch> = {}): ArchivedSearch => ({
  queryId: 'q1',
  ts,
  body: 'cheapest',
  ids: [`at${String(ts)}`],
  whole: false,
  ...over,
});

describe('repeatCandidates', () => {
  it("a check takes the newest search of its query id and body at or before it and the first of that body from minGapMs to maxGapMs after that search, both ends in, and its strangers' asks", async () => {
    const [row, ...rest] = await candidates(
      [{ ts: 50 }],
      [
        search(10),
        search(40),
        search(45, { body: 'dearest' }),
        search(51),
        search(139),
        search(140, { whole: true }),
        search(200),
      ],
    );
    expect(rest).toEqual([]);
    expect(row?.check).toMatchObject({ id: 1, low: 40 });
    expect(row).toMatchObject({ body: 'cheapest', asks: '[["a",40],["b",null]]' });
    expect([row?.pageTs, row?.page, row?.laterTs, row?.later, row?.laterWhole]).toEqual([
      40,
      '["at40"]',
      140,
      '["at140"]',
      true,
    ]);
    const at = async (ts: number) => (await candidates([{ ts: 50 }], [search(40), search(ts)]))[0];
    expect((await at(1040))?.laterTs).toBe(1040);
    expect((await at(1041))?.laterTs).toBeNull();
  });

  it('from rules version 3 a check is held at its price and its page keeps the asks the filter rejected, before it at the band low without them', async () => {
    const rows = await candidates([{ ts: 50 }, { ts: 60, rulesV: 3 }], [search(40)]);
    expect(rows.map((r) => [r.check.low, r.asks])).toEqual([
      [40, '[["a",40],["b",null]]'],
      [3, '[["a",40],["b",null],["c",3]]'],
    ]);
  });

  it('a check with no archived search and one with no query keep a row with no page, a check that is not graded has none', async () => {
    const rows = await candidates(
      [
        { ts: 50, query: 'q2' },
        { ts: 51, query: null, body: null },
        { ts: 52, status: 'no-market' },
        { ts: 53, league: 'Standard' },
      ],
      [search(40), search(200)],
    );
    expect(rows.map((r) => [r.check.id, r.pageTs, r.laterTs])).toEqual([
      [1, null, null],
      [2, null, null],
    ]);
  });
});
