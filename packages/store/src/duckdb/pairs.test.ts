// @layer module. The new-arm candidate queries over s_ tables seeded as the snapshot loader leaves them.
import { describe, expect, it } from 'vitest';
import { PRICE_RUN_VERSION } from '@exile-workbench/contracts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { wrapReadConnection } from '../read-conn.ts';
import { openDuckDb, type DbCell, type GradingDb } from './open.ts';
import {
  gradedChecks,
  ledgerCandidates,
  noteCandidates,
  vanishCandidates,
  windowCounts,
} from './pairs.ts';
import { SNAPSHOT_READS, loadSnapshotRows } from './snapshot-rows.ts';

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined } as const;
const clocks = {
  nowMs: () => 0,
  monoMs: () => 0,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: () => () => undefined,
} as const;

/** Empty s_ tables, as the loader makes them over a fresh migrated copy. */
const withTables = async (body: (db: GradingDb) => Promise<void>): Promise<void> => {
  const opened = await openDuckDb({ tempDir: 'unused-no-spill' });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  const raw = fullSchemaDb();
  try {
    await loadSnapshotRows({
      conn: wrapReadConnection(raw, clocks, silent),
      db: opened.value,
      league: 'Dawn',
    });
    await body(opened.value);
  } finally {
    raw.close();
    opened.value.close();
  }
};

const columnsOf = (table: string): readonly string[] =>
  SNAPSHOT_READS.find((r) => r.table === table)?.columns.map((c) => c.name) ?? [];

const put = async (
  db: GradingDb,
  table: string,
  rows: readonly (readonly DbCell[])[],
): Promise<void> => {
  await db.appendRows(`s_${table}`, columnsOf(table), rows);
};

type CheckIn = {
  readonly id: number;
  readonly ts?: number;
  readonly kind?: string;
  readonly hash?: string;
  readonly text?: string;
  readonly status?: string | null;
  readonly answerV?: number | null;
  readonly low?: number | null;
  readonly rulesV?: number;
  /** The headline, the band's low when absent. */
  readonly price?: number | null;
  readonly divine?: number | null;
  readonly vector?: string;
};

const lowOf = ({ low }: CheckIn): number | null => (low === undefined ? 40 : low);

const check = (c: CheckIn): readonly DbCell[] => [
  c.id,
  c.ts ?? c.id,
  c.kind ?? 'run',
  'panel',
  c.hash ?? `h${String(c.id)}`,
  c.text ?? 'Rarity: Rare',
  'Rings',
  c.status === undefined ? 'ok' : c.status,
  c.answerV === undefined ? 1 : c.answerV,
  c.rulesV ?? 3,
  lowOf(c),
  c.divine === undefined ? 150 : c.divine,
  1.5,
  c.vector ?? '[]',
  c.price === undefined ? lowOf(c) : c.price,
];

describe('graded answer version', () => {
  it('M2 review C-W3: the graded answer_v is PRICE_RUN_VERSION, which is 1', () => {
    expect(
      PRICE_RUN_VERSION,
      'PRICE_RUN_VERSION moved: R13 reads price, band.low, rates and modVector from answer by JSON path, re-check those paths for the new answer shape before grading it',
    ).toBe(1);
  });
});

describe('gradedChecks', () => {
  it('only kind run or reprice, answer_v 1, status ok, a band low above 0 and both rates above 0 are graded, and windowCounts counts every status of the rows whose answer_v is not 0 with refused for NULL and the answer_v 0 rows once as exported', async () => {
    await withTables(async (db) => {
      await put(db, 'price_checks', [
        check({ id: 1 }),
        check({ id: 2, kind: 'reprice' }),
        check({ id: 3, kind: 'harvest' }),
        check({ id: 4, status: 'insufficient_data', low: null }),
        check({ id: 5, low: 0 }),
        check({ id: 6, divine: null }),
        check({ id: 7, status: null, low: null }),
        check({ id: 8, answerV: 0 }),
        check({ id: 9, answerV: null }),
        check({ id: 10, price: 0 }),
        check({ id: 11, low: null, price: 5 }),
      ]);
      expect((await gradedChecks(db)).map((c) => c.id)).toEqual([1, 2]);
      expect((await gradedChecks(db))[0]).toEqual({
        id: 1,
        ts: 1,
        kind: 'run',
        itemHash: 'h1',
        itemText: 'Rarity: Rare',
        category: 'Rings',
        rulesV: 3,
        low: 40,
        rateDivine: 150,
        rateExalted: 1.5,
        modVector: '[]',
      });
      expect(await windowCounts(db)).toEqual({
        byStatus: { ok: 8, insufficient_data: 1, refused: 1 },
        exported: 1,
      });
    });
  });
});

describe('vanishCandidates', () => {
  it("each vanish row comes with its prior check's modVector and graded flag", async () => {
    await withTables(async (db) => {
      await put(db, 'price_checks', [
        check({ id: 1, vector: '[1]' }),
        check({ id: 2, status: 'no-market' }),
      ]);
      await put(db, 'market_vanishes', [
        [1, '[1]', 20, 'L1'],
        [2, '[]', 10, 'L2'],
      ]);
      const rows = await vanishCandidates(db);
      expect(
        rows.map((r) => [r.priorCheckId, r.modVector, r.askChaos, r.check?.modVector ?? null]),
      ).toEqual([
        [1, '[1]', 20, '[1]'],
        [2, '[]', 10, null],
      ]);
    });
  });
});

describe('ledgerCandidates', () => {
  it('a sale takes the newest run with ts at or before sold_at, ties by the larger check_id, a sale with no earlier run comes with a null check, and a sale whose archive_file starts export-pg/ comes flagged exported', async () => {
    await withTables(async (db) => {
      await put(db, 'price_checks', [
        check({ id: 1 }),
        check({ id: 2 }),
        check({ id: 3 }),
        check({ id: 4 }),
      ]);
      await put(db, 'market_watch_runs', [
        [1, 1, 'L1'],
        [3, 5, 'L1'],
        [2, 1, 'L2'],
        [4, 1, 'L2'],
      ]);
      await put(db, 'merchant_sales', [
        ['L1', 4, 2, 'divine', 'sales/2026-10-01.jsonl'],
        ['L2', 1, 3, 'chaos', 'sales/2026-10-01.jsonl'],
        ['L3', 9, 3, 'chaos', 'sales/2026-10-01.jsonl'],
        ['L1', 6, 1, 'chaos', 'export-pg/merchant_sales/2026-10-01.jsonl'],
      ]);
      const rows = await ledgerCandidates(db);
      expect(
        rows.map((r) => [r.listingId, r.soldAt, r.matched, r.check?.id ?? null, r.exported]),
      ).toEqual([
        ['L2', 1, true, 4, false],
        ['L1', 4, true, 1, false],
        ['L1', 6, true, 3, true],
        ['L3', 9, false, null, false],
      ]);
    });
  });
});

describe('noteCandidates', () => {
  it('per item hash the latest graded run by ts then id whose item text holds a Note line', async () => {
    await withTables(async (db) => {
      const note = 'Rarity: Rare\r\nDoom Loop\r\n--------\r\nNote: ~b/o 3 divine';
      await put(db, 'price_checks', [
        check({ id: 1, hash: 'a', ts: 10, text: note }),
        check({ id: 2, hash: 'a', ts: 20, text: note }),
        check({ id: 3, hash: 'a', ts: 20, text: note }),
        check({ id: 4, hash: 'a', ts: 30, text: 'Rarity: Rare' }),
        check({ id: 5, hash: 'a', ts: 40, text: note, status: 'no-market' }),
        check({ id: 6, hash: 'b', ts: 10, text: note, kind: 'reprice' }),
        check({ id: 7, hash: 'c', ts: 10, text: note }),
      ]);
      expect((await noteCandidates(db)).map((c) => c.id)).toEqual([3, 7]);
    });
  });

  it('from rules version 3 the graded number is the price shown, before it the band low, whatever the row holds', async () => {
    await withTables(async (db) => {
      await put(db, 'price_checks', [
        check({ id: 1, rulesV: 2, low: 40, price: 7 }),
        check({ id: 2, rulesV: 3, low: 40, price: 7 }),
      ]);
      expect((await gradedChecks(db)).map((c) => [c.rulesV, c.low])).toEqual([
        [2, 40],
        [3, 7],
      ]);
    });
  });

  it('a note is held against both numbers an earlier check showed: its price and the ask for somebody who can wait', async () => {
    await withTables(async (db) => {
      const note = 'Rarity: Rare\r\nDoom Loop\r\n--------\r\nNote: ~b/o 3 divine';
      await put(db, 'price_checks', [
        check({ id: 1, hash: 'a', ts: 10, low: 360, price: 90 }),
        check({ id: 2, hash: 'a', ts: 20, text: note }),
      ]);
      const [candidate] = await noteCandidates(db);
      expect(candidate?.earlier.map(({ low }) => low)).toEqual([90, 360]);
    });
  });

  it('M2 review C-S1: each candidate carries the band.low and rates of every check of its item hash with an earlier ts, any status or kind, none of another hash', async () => {
    await withTables(async (db) => {
      const note = 'Rarity: Rare\r\nDoom Loop\r\n--------\r\nNote: ~b/o 3 divine';
      await put(db, 'price_checks', [
        check({ id: 1, hash: 'a', ts: 10, low: 360, divine: 120 }),
        check({ id: 2, hash: 'a', ts: 15, kind: 'reprice', status: 'no-market', low: 50 }),
        check({ id: 3, hash: 'a', ts: 18, low: null }),
        check({ id: 4, hash: 'a', ts: 20, text: note }),
        check({ id: 5, hash: 'a', ts: 20, low: 777 }),
        check({ id: 6, hash: 'b', ts: 5, low: 360 }),
      ]);
      const [candidate] = await noteCandidates(db);
      expect(candidate?.id).toBe(4);
      expect(candidate?.earlier).toEqual([
        { ts: 10, low: 360, rateDivine: 120, rateExalted: 1.5 },
        { ts: 15, low: 50, rateDivine: 150, rateExalted: 1.5 },
      ]);
    });
  });
});
