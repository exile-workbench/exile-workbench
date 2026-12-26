// @layer module. S30 R9, D-S30P-2: PoE1's graded population and scan vanish candidates, over a migrated state file loaded as the grading child loads it.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { wrapReadConnection } from '../read-conn.ts';
import { openDuckDb, type GradingDb } from './open.ts';
import { gradedChecks, noteCandidates, scanVanishCandidates, vanishCandidates } from './pairs.ts';
import { loadSnapshotRows, SNAPSHOT_READS, snapshotReadsOf } from './snapshot-rows.ts';

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined } as const;
const clocks = {
  nowMs: () => 0,
  monoMs: () => 0,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: () => () => undefined,
} as const;
const NOTE = 'Rarity: Rare\nDoom Loop\n--------\nNote: ~price 3 divine';

type CheckIn = {
  readonly ts: number;
  readonly kind?: string;
  readonly status?: string | null;
  readonly answerV?: number;
  readonly low?: number | null;
  readonly rates?: Readonly<Record<string, number | null>>;
  readonly queryId?: string | null;
  readonly hash?: string;
  readonly text?: string;
  readonly league?: string;
};

/** Inserts a check and answers its id. */
const check = (raw: Database.Database, c: CheckIn): number =>
  Number(
    raw
      .prepare(
        `INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, category, status, answer_v, rules_v, answer, league, searches, fetches)
         VALUES (?, ?, 'panel', ?, ?, 'Ring', ?, ?, 1, ?, ?, 1, 1)`,
      )
      .run(
        c.ts,
        c.kind ?? 'run',
        c.hash ?? `h${String(c.ts)}`,
        c.text ?? 'Rarity: Rare',
        c.status === undefined ? 'ok' : c.status,
        c.answerV ?? 1,
        JSON.stringify({
          band: c.low === null ? null : { low: c.low ?? 40, high: 80 },
          rates: c.rates ?? { divine: 200 },
          modVector: [],
          queryId: c.queryId === undefined ? 'q1' : c.queryId,
        }),
        c.league ?? 'Mercenaries',
      ).lastInsertRowid,
  );

const scan = (
  raw: Database.Database,
  v: {
    readonly ts: number;
    readonly listing: string;
    readonly query: string;
    readonly league?: string;
  },
): void => {
  raw
    .prepare(
      `INSERT INTO scan_vanishes (vanished_at_ms, league, listing_id, query_id, scan_run_id, last_seen_at_ms, ask_amount, ask_currency)
       VALUES (?, ?, ?, ?, 1, 1, 2, 'divine')`,
    )
    .run(v.ts, v.league ?? 'Mercenaries', v.listing, v.query);
};

const mine = (raw: Database.Database, listing: string, league = 'Mercenaries'): void => {
  raw
    .prepare(
      `INSERT INTO my_listings (league, listing_id, account, first_seen_ms, last_seen_ms) VALUES (?, ?, 'Seller1#0001', 1, 2)`,
    )
    .run(league, listing);
};

const market = (raw: Database.Database, listing: string, prior: number): void => {
  raw
    .prepare(
      `INSERT INTO market_vanishes (ts, league, listing_id, mod_vector, prior_check_id, check_id, ask_amount, ask_currency, ask_chaos, indexed)
       VALUES (500, 'Mercenaries', ?, '[]', ?, ?, 20, 'chaos', 20, NULL)`,
    )
    .run(listing, prior, prior);
};

/** The PoE1 snapshot of a migrated state file `seed` filled, loaded into DuckDB. */
const withPoe1 = async (
  seed: (raw: Database.Database) => void,
  body: (db: GradingDb, loaded: Awaited<ReturnType<typeof loadSnapshotRows>>) => Promise<void>,
): Promise<void> => {
  const opened = await openDuckDb({ tempDir: 'unused-no-spill' });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  const raw = fullSchemaDb();
  try {
    seed(raw);
    const loaded = await loadSnapshotRows({
      conn: wrapReadConnection(raw, clocks, silent),
      db: opened.value,
      league: 'Mercenaries',
      game: 'poe1',
    });
    await body(opened.value, loaded);
  } finally {
    raw.close();
    opened.value.close();
  }
};

describe('snapshotReadsOf', () => {
  it("poe2 is S18's list itself, and poe1 adds query_id to price_checks and the scan_vanishes and my_listings tables, nothing else", () => {
    expect(snapshotReadsOf('poe2')).toBe(SNAPSHOT_READS);
    const names = (game: 'poe1' | 'poe2') =>
      snapshotReadsOf(game).map((r) => [r.table, ...r.columns.map((c) => c.name)]);
    const [checks, ...rest] = names('poe2');
    expect(names('poe1')).toEqual([
      [...(checks ?? []), 'query_id'],
      ...rest,
      ['scan_vanishes', 'listing_id', 'query_id', 'ts', 'ask_amount', 'ask_currency'],
      ['my_listings', 'listing_id'],
    ]);
  });
});

describe('PoE1 graded checks', () => {
  it('a check with rate_divine 200 and no exalted rate is graded, the PoE2 predicate leaves it out, and kind note, another answer_v, status refused, no band or no divine rate is not', async () => {
    await withPoe1(
      (raw) => {
        check(raw, { ts: 1 });
        check(raw, { ts: 2, kind: 'reprice' });
        check(raw, { ts: 3, kind: 'note' });
        check(raw, { ts: 4, answerV: 2 });
        check(raw, { ts: 5, status: 'refused' });
        check(raw, { ts: 6, low: null });
        check(raw, { ts: 7, rates: { exalted: 2 } });
        check(raw, { ts: 8, rates: { divine: 200, exalted: 2 } });
        check(raw, { ts: 9, league: 'Standard' });
      },
      async (db) => {
        const graded = await gradedChecks(db, 'poe1');
        expect(graded.map((c) => [c.id, c.rateDivine, c.rateExalted])).toEqual([
          [1, 200, null],
          [2, 200, null],
          [8, 200, 2],
        ]);
        expect((await gradedChecks(db)).map((c) => c.id)).toEqual([8]);
      },
    );
  });

  it('a note candidate and a market vanish take the PoE1 population, an earlier band with no exalted rate kept', async () => {
    await withPoe1(
      (raw) => {
        check(raw, { ts: 1, hash: 'a' });
        check(raw, { ts: 2, hash: 'a', text: NOTE });
        market(raw, 'L1', 1);
      },
      async (db) => {
        const [note] = await noteCandidates(db, 'poe1');
        expect([note?.id, note?.earlier]).toEqual([
          2,
          [{ ts: 1, low: 40, rateDivine: 200, rateExalted: null }],
        ]);
        expect(await noteCandidates(db)).toEqual([]);
        expect((await vanishCandidates(db, 'poe1')).map((v) => v.check?.id)).toEqual([1]);
        expect((await vanishCandidates(db)).map((v) => v.check)).toEqual([null]);
      },
    );
  });
});

describe('scanVanishCandidates', () => {
  it('a scan vanish takes the newest graded check of its query id before it, ties by the larger id, none at or after it, ungraded, of another query or with no query, and a listing a market vanish holds is left out', async () => {
    await withPoe1(
      (raw) => {
        check(raw, { ts: 10 }); // 1
        check(raw, { ts: 20 }); // 2
        check(raw, { ts: 20 }); // 3
        check(raw, { ts: 25, status: 'no-market' }); // 4
        check(raw, { ts: 30 }); // 5
        check(raw, { ts: 5, queryId: 'q2' }); // 6
        check(raw, { ts: 5, queryId: null }); // 7
        scan(raw, { ts: 30, listing: 'A', query: 'q1' });
        scan(raw, { ts: 15, listing: 'B', query: 'q1' });
        scan(raw, { ts: 10, listing: 'C', query: 'q1' });
        scan(raw, { ts: 99, listing: 'D', query: 'q9' });
        scan(raw, { ts: 99, listing: 'E', query: 'q2' });
        scan(raw, { ts: 99, listing: 'F', query: 'q2' });
        scan(raw, { ts: 99, listing: 'G', query: 'q1', league: 'Standard' });
        market(raw, 'F', 1);
      },
      async (db, loaded) => {
        expect(loaded.counts['scan_vanishes']).toBe(6);
        const rows = await scanVanishCandidates(db);
        expect(rows.map((r) => [r.listingId, r.check?.id ?? null])).toEqual([
          ['B', 1],
          ['A', 3],
          ['E', 6],
          ['C', null],
          ['D', null],
        ]);
        expect(rows[0]).toMatchObject({ askAmount: 2, askCurrency: 'divine' });
      },
    );
  });

  it("a scan vanish of a listing my_listings holds in this league is no candidate, a stranger's and one held in another league are", async () => {
    await withPoe1(
      (raw) => {
        check(raw, { ts: 10 });
        scan(raw, { ts: 30, listing: 'own', query: 'q1' });
        scan(raw, { ts: 30, listing: 'stranger', query: 'q1' });
        scan(raw, { ts: 30, listing: 'elsewhere', query: 'q1' });
        mine(raw, 'own');
        mine(raw, 'elsewhere', 'Standard');
      },
      async (db) => {
        const rows = await scanVanishCandidates(db);
        expect(rows.map((r) => [r.listingId, r.check?.id])).toEqual([
          ['elsewhere', 1],
          ['stranger', 1],
        ]);
      },
    );
  });

  it('a listing two scan rows hold is one candidate', async () => {
    await withPoe1(
      (raw) => {
        check(raw, { ts: 10 });
        scan(raw, { ts: 30, listing: 'A', query: 'q1' });
        scan(raw, { ts: 40, listing: 'A', query: 'q1' });
      },
      async (db) => {
        expect((await scanVanishCandidates(db)).map((r) => r.listingId)).toEqual(['A']);
      },
    );
  });

  it('a copy with no scan_vanishes table reads empty and names it absent', async () => {
    await withPoe1(
      (raw) => {
        raw.exec('DROP TABLE scan_vanishes');
      },
      async (db, loaded) => {
        expect(loaded.absentTables).toEqual(['scan_vanishes']);
        expect(await scanVanishCandidates(db)).toEqual([]);
      },
    );
  });
});
