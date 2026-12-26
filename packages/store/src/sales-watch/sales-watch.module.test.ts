// @layer module. S12c R10, R14 / AC14, AC17: the SalesWatchStore over the real Store and over a database file, its refusal and its read errors.
// lift-verified 2026-10-31 no-restricted-imports fires on node:fs without it
// eslint-disable-next-line no-restricted-imports -- AC14 closes and reopens a real database file in a temp folder
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import { createTestStore } from '../../testing/create-test-store.ts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { applyMigrations } from '../migrations.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { DERIVERS } from '../rebuild/derivers.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { createWriter } from '../writer/writer.ts';
import { createSalesWatchStore } from './sales-watch.ts';
import type { LedgerRow, SalesWrite } from './types.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;
const id = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));

const row = (n: number, file: string): LedgerRow => ({
  listingId: id(n),
  soldAt: 1_000 * n,
  priceAmount: n,
  priceCurrency: 'divine',
  chaosValue: null,
  rateDivine: null,
  rateExalted: null,
  item: '{}',
  archive: { file, offset: n, length: 10 },
  resultIndex: n - 1,
});

const write = (rows: readonly LedgerRow[], own: readonly ListingId[] = []): SalesWrite => ({
  league: LEAGUE,
  firstSeen: NOW,
  rows,
  ownIds: new Set(own),
  stampedAt: NOW,
});

// A NaN amount is JSON null: the NOT NULL column refuses the whole op.
const refused = (n: number): LedgerRow => ({ ...row(n, 'f'), priceAmount: Number.NaN });

describe('sales-watch store', () => {
  it('DERIVERS holds no entry for merchant_sales or sold_stamps, and a page written twice through record keeps each row first archive pointer and result index', async () => {
    expect(DERIVERS.map((d) => d.table)).not.toContain('merchant_sales');
    expect(DERIVERS.map((d) => d.table)).not.toContain('sold_stamps');
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    const first = t.store.salesWatch.record(write([row(1, 'a'), row(2, 'a')]));
    await t.mono.advanceAsync(0);
    await first;
    const second = t.store.salesWatch.record(
      write([
        { ...row(1, 'b'), resultIndex: 5 },
        { ...row(2, 'b'), resultIndex: 6 },
      ]),
    );
    await t.mono.advanceAsync(0);
    expect(await second).toEqual({ ok: true, value: { inserted: 0, stamped: 0 } });
    const page = t.store.salesWatch.salesPage(LEAGUE, null, 10);
    expect(page.ok ? page.value.rows.map((r) => [r.archive.file, r.resultIndex]) : null).toEqual([
      ['a', 1],
      ['a', 0],
    ]);
  });

  it('a write the database refuses answers Err store.write with no row, and after close and reopen both tables are empty', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    const answer = t.store.salesWatch.record(write([row(1, 'a'), refused(2)], [id(1)]));
    await t.mono.advanceAsync(0);
    expect(await answer).toMatchObject({ ok: false, error: { code: 'store.write' } });
    const page = t.store.salesWatch.salesPage(LEAGUE, null, 10);
    expect(page.ok ? page.value.rows : null).toEqual([]);

    const dir = mkdtempSync(join(tmpdir(), 'ew-sales-store-'));
    try {
      const path = join(dir, 'state.db');
      const db = new Database(path);
      expect(applyMigrations(db, fullSchemaFolders(), { nowMs: () => 0, logger: silent }).ok).toBe(
        true,
      );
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
      const store = createSalesWatchStore({ writer, readDb: db, clocks });
      const fileAnswer = store.record(write([row(1, 'a'), refused(2)], [id(1)]));
      await mono.advanceAsync(0);
      expect(await fileAnswer).toMatchObject({ ok: false, error: { code: 'store.write' } });
      db.close();
      const reopened = new Database(path, { readonly: true });
      const reread = createSalesWatchStore({ writer, readDb: reopened, clocks });
      const after = reread.salesPage(LEAGUE, null, 10);
      expect(after.ok ? after.value.rows : null).toEqual([]);
      const stamps = reread.newestStamps(LEAGUE, null);
      expect(stamps.ok ? stamps.value : null).toEqual([]);
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('createTestStore answers salesWatch, record answers inserted and stamped, and a closed read connection answers Err store.read', async () => {
    const t = createTestStore({ folders: fullSchemaFolders(), now: NOW });
    const answer = t.store.salesWatch.record(write([row(1, 'a'), row(2, 'a')], [id(2)]));
    await t.mono.advanceAsync(0);
    expect(await answer).toEqual({ ok: true, value: { inserted: 2, stamped: 1 } });
    const stamps = t.store.salesWatch.newestStamps(LEAGUE, [id(2)]);
    expect(stamps.ok ? stamps.value.map((s) => s.listingId) : null).toEqual([id(2)]);

    const db = new Database(':memory:');
    db.close();
    const closed = createSalesWatchStore({
      writer: { submit: async () => Promise.resolve({ ok: true, value: undefined }) },
      readDb: db,
      clocks: fakeStoreClocks(new FakeWallClock(NOW), new FakeMonoClock()),
    });
    expect(closed.newestStamps(LEAGUE, null)).toMatchObject({
      ok: false,
      error: { code: 'store.read' },
    });
    expect(closed.salesPage(LEAGUE, null, 1)).toMatchObject({
      ok: false,
      error: { code: 'store.read' },
    });
  });
});
