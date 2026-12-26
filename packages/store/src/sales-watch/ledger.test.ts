// @layer module. S12c R10, R11, R14 / AC11, AC13, AC14, AC17: the ledger op over the writer, its dedup, its stamps of fresh own keys, and its rollback.
// lift-verified 2026-10-31 no-restricted-imports fires on node:fs without it
// eslint-disable-next-line no-restricted-imports -- AC14 closes and reopens a real database file in a temp folder
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { applyMigrations } from '../migrations.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import type { SqlOp } from '../writer/ops.ts';
import { createWriter } from '../writer/writer.ts';
import { salesOp } from './ledger.ts';
import type { LedgerRow, SalesWrite } from './types.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;
const id = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));

const row = (n: number, file = 'trade2-history/2026-10-31.jsonl', offset = 0): LedgerRow => ({
  listingId: id(n),
  soldAt: 1_000 * n,
  priceAmount: n,
  priceCurrency: 'divine',
  chaosValue: 120 * n,
  rateDivine: 120,
  rateExalted: 1,
  item: `{"id":"${String(n)}"}`,
  archive: { file, offset, length: 10 },
  resultIndex: n - 1,
});

const write = (rows: readonly LedgerRow[], own: readonly ListingId[] = []): SalesWrite => ({
  league: LEAGUE,
  firstSeen: NOW,
  rows,
  ownIds: new Set(own),
  stampedAt: NOW + 1,
});

const writerOver = (db: Database.Database) => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({
    db: guardWriterDb(db, MUTABLE_TABLES),
    appender,
    clocks,
    logger: silent,
  });
  return {
    submit: async (op: SqlOp) => {
      const result = writer.submit(op);
      await mono.advanceAsync(0);
      return result;
    },
  };
};

const count = (db: Database.Database, table: string): unknown =>
  db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();

describe('sales ledger op', () => {
  it('the same 3 rows written twice insert 3 then 0 and the table holds 3', async () => {
    const db = migratedMemoryDb(fullSchemaFolders());
    const w = writerOver(db);
    const rows = [row(1), row(2), row(3)];
    const first = salesOp(write(rows));
    expect((await w.submit(first)).ok).toBe(true);
    const second = salesOp(write(rows));
    expect((await w.submit(second)).ok).toBe(true);
    expect([first.result().inserted, second.result().inserted]).toEqual([3, 0]);
    expect(count(db, 'merchant_sales')).toEqual({ n: 3 });
  });

  it('3 fresh rows of which 2 name own ids append 2 sold_stamps with evidence ledger amount and currency, and the same write again appends 0', async () => {
    const db = migratedMemoryDb(fullSchemaFolders());
    const w = writerOver(db);
    const rows = [row(1), row(2), row(3)];
    const first = salesOp(write(rows, [id(1), id(3), id(9)]));
    await w.submit(first);
    expect(first.result()).toEqual({ inserted: 3, stamped: 2 });
    expect(
      db
        .prepare(
          'SELECT listing_id, sold_at, stamped_at, evidence FROM sold_stamps ORDER BY sold_at',
        )
        .all(),
    ).toEqual([
      {
        listing_id: id(1),
        sold_at: 1000,
        stamped_at: NOW + 1,
        evidence: '{"ledger":{"amount":1,"currency":"divine"}}',
      },
      {
        listing_id: id(3),
        sold_at: 3000,
        stamped_at: NOW + 1,
        evidence: '{"ledger":{"amount":3,"currency":"divine"}}',
      },
    ]);
    const again = salesOp(write(rows, [id(1), id(3)]));
    expect((await w.submit(again)).ok).toBe(true);
    expect(again.result()).toEqual({ inserted: 0, stamped: 0 });
    expect(count(db, 'sold_stamps')).toEqual({ n: 2 });
  });

  it('a row re-served by a second line keeps the first line archive_file, archive_offset and result_index', async () => {
    const db = migratedMemoryDb(fullSchemaFolders());
    const w = writerOver(db);
    await w.submit(salesOp(write([row(1, 'trade2-history/a.jsonl', 5)])));
    await w.submit(salesOp(write([{ ...row(1, 'trade2-history/b.jsonl', 9), resultIndex: 7 }])));
    expect(
      db.prepare('SELECT archive_file, archive_offset, result_index FROM merchant_sales').all(),
    ).toEqual([{ archive_file: 'trade2-history/a.jsonl', archive_offset: 5, result_index: 0 }]);
  });

  it('an op whose stamp statement throws inside the writer transaction leaves neither merchant_sales nor sold_stamps rows after the file is closed and reopened', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-sales-'));
    try {
      const path = join(dir, 'state.db');
      const db = new Database(path);
      expect(applyMigrations(db, fullSchemaFolders(), { nowMs: () => 0, logger: silent }).ok).toBe(
        true,
      );
      const w = writerOver(db);
      // The stamp statement throws inside the open transaction, after the ledger insert ran: a connection-only trigger.
      db.exec(
        "CREATE TEMP TRIGGER stamp_fails BEFORE INSERT ON sold_stamps BEGIN SELECT RAISE(ABORT, 'stamp statement failed'); END",
      );
      const op = salesOp(write([row(1), row(2)], [id(1)]));
      expect((await w.submit(op)).ok).toBe(false);
      db.close();
      const reopened = new Database(path, { readonly: true });
      expect([count(reopened, 'merchant_sales'), count(reopened, 'sold_stamps')]).toEqual([
        { n: 0 },
        { n: 0 },
      ]);
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
