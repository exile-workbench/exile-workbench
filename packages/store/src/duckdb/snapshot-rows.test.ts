// @layer module. The snapshot loader fills each s_ table with the league's rows of a fully migrated copy, and an absent table reads empty.
import { describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { wrapReadConnection } from '../read-conn.ts';
import { openDuckDb, type GradingDb } from './open.ts';
import { loadSnapshotRows } from './snapshot-rows.ts';

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined } as const;
const clocks = {
  nowMs: () => 0,
  monoMs: () => 0,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: () => () => undefined,
} as const;

const ANSWER = JSON.stringify({
  price: { amount: 33, currency: 'chaos' },
  band: { low: 40, high: 60 },
  rates: { divine: 150, exalted: 1.5 },
  modVector: [{ id: 'explicit.a', text: '+# to Life', min: 30 }],
});

const seed = (raw: Database.Database): void => {
  const check = raw.prepare(
    `INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, category, status, answer_v, rules_v, answer, league, searches, fetches)
     VALUES (?, 'run', 'panel', ?, 'Rarity: Rare', 'Rings', 'ok', 1, 2, ?, ?, 1, 1)`,
  );
  check.run(100, 'h1', ANSWER, 'Dawn');
  check.run(200, 'h2', ANSWER, 'Standard');
  raw
    .prepare(
      `INSERT INTO market_watch_runs (check_id, ts, league, listing_id, kind, status, verdict) VALUES (1, 100, 'Dawn', 'L1', 'run', 'ok', NULL)`,
    )
    .run();
  raw
    .prepare(
      `INSERT INTO market_vanishes (ts, league, listing_id, mod_vector, prior_check_id, check_id, ask_amount, ask_currency, ask_chaos, indexed)
       VALUES (150, 'Dawn', 'L9', '[]', 1, 1, 20, 'chaos', 20, NULL)`,
    )
    .run();
  raw
    .prepare(
      `INSERT INTO merchant_sales (listing_id, league, sold_at, price_amount, price_currency, rate_divine, rate_exalted, chaos_value, item, result_index, archive_file, archive_offset, archive_length, first_seen)
       VALUES ('L1', 'Dawn', 400, 2, 'divine', NULL, NULL, NULL, '{}', 0, 'sales/2026-10-01.jsonl', 0, 1, 300)`,
    )
    .run();
  raw
    .prepare(
      `INSERT INTO listing_snapshots (ts, league, listing_id, origin, query_id, result_index, price_amount, price_currency, flags, mod_lines, archive_file, archive_offset, archive_length)
       VALUES (90, 'Dawn', 'L1', 'harvest', NULL, 0, 3, 'divine', '[]', '[]', 'trade/2026-10-01.jsonl', 0, 1)`,
    )
    .run();
};

const withDb = async (body: (db: GradingDb) => Promise<void>): Promise<void> => {
  const opened = await openDuckDb({ tempDir: 'unused-no-spill' });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  try {
    await body(opened.value);
  } finally {
    opened.value.close();
  }
};

describe('loadSnapshotRows', () => {
  it("a migrated temp state file with rows written through their store write paths fills each s_ table with the league's rows and the listed columns, and with merchant_sales dropped from the copy s_merchant_sales is empty and absentTables names it", async () => {
    const raw = fullSchemaDb();
    seed(raw);
    await withDb(async (db) => {
      const loaded = await loadSnapshotRows({
        conn: wrapReadConnection(raw, clocks, silent),
        db,
        league: 'Dawn',
      });
      expect(loaded).toEqual({
        absentTables: [],
        counts: {
          price_checks: 1,
          market_watch_runs: 1,
          market_vanishes: 1,
          merchant_sales: 1,
          listing_snapshots: 1,
        },
      });
      expect(await db.all('SELECT * FROM s_price_checks')).toEqual([
        {
          id: 1,
          ts: 100,
          kind: 'run',
          origin: 'panel',
          item_hash: 'h1',
          item_text: 'Rarity: Rare',
          category: 'Rings',
          status: 'ok',
          answer_v: 1,
          rules_v: 2,
          band_low: 40,
          rate_divine: 150,
          rate_exalted: 1.5,
          mod_vector: '[{"id":"explicit.a","text":"+# to Life","min":30}]',
          price_chaos: 33,
        },
      ]);
      expect(await db.all('SELECT * FROM s_merchant_sales')).toEqual([
        {
          listing_id: 'L1',
          sold_at: 400,
          price_amount: 2,
          price_currency: 'divine',
          archive_file: 'sales/2026-10-01.jsonl',
        },
      ]);
      expect(await db.all('SELECT * FROM s_listing_snapshots')).toEqual([
        { ts: 90, listing_id: 'L1', price_amount: 3, price_currency: 'divine' },
      ]);
    });
    raw.exec('DROP TABLE merchant_sales');
    await withDb(async (db) => {
      const loaded = await loadSnapshotRows({
        conn: wrapReadConnection(raw, clocks, silent),
        db,
        league: 'Dawn',
      });
      expect(loaded.absentTables).toEqual(['merchant_sales']);
      expect(await db.all('SELECT count(*) AS n FROM s_merchant_sales')).toEqual([{ n: 0 }]);
    });
    raw.close();
  });
});
