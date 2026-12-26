// @layer budget (AC48 names 30 days, a database of 300 MB: writing it is 1.5 s, and only its size shows what a read of it takes). S5 R25, AC48: reads timed on the monotonic clock, and every M1 read query under 1000 ms over 30 days of the growth model in a temp-file database.
// eslint-disable-next-line no-restricted-imports -- AC48 is one of the ACs the S5 constraints allow a temp directory
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../testing/fake-clocks.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../testing/migrated-db.ts';
import { seedGrowth } from '../testing/seed-growth.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import { createMeta } from './meta/meta.ts';
import { applyMigrations } from './migrations.ts';
import { queryCached } from './pricing/queries.ts';
import { openReadConnection, wrapReadConnection } from './read-conn.ts';
import { createTradeStore } from './trade/listings.ts';
import type { WriteResult } from './writer/writer.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const DAYS = 30;
const LONG_READ_MS = 1000;
const WINDOW_48H_MS = 172_800_000;

type Warned = { readonly obj: object; readonly msg: string };

const capturing = (warned: Warned[]): StoreLogger => ({
  info: () => undefined,
  warn: (obj, msg) => {
    warned.push({ obj, msg });
  },
  error: () => undefined,
});

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const realMonoMs = (): number =>
  // eslint-disable-next-line no-restricted-properties -- AC48 measures each read on the real monotonic clock (S5 R25)
  performance.now();

// AC48's second half runs on the real monotonic clock: the reads are measured, not simulated. No timer is used.
const realClocks = (): StoreClocks => ({
  nowMs: () => NOON_26,
  monoMs: realMonoMs,
  yieldMacrotask: async () => Promise.resolve(),
  setTimeout: () => () => undefined,
});

const noWrite = {
  ok: false,
  error: { code: 'store.write', detail: 'no write in a read test' },
} as const satisfies WriteResult;

const fail = (what: string): never => {
  throw new Error(what);
};

describe('read connection', () => {
  it('a 1001 ms read raises longReads by 1 naming the query and every M1 read query over 30 days of the growth model finishes under 1000 ms', async () => {
    const mono = new FakeMonoClock();
    const warned: Warned[] = [];
    const fake = wrapReadConnection(
      migratedMemoryDb(M1_FOLDERS),
      fakeStoreClocks(new FakeWallClock(NOON_26), mono),
      capturing(warned),
    );
    fake.timed('price.exactly1000', () => {
      mono.advance(1000);
    });
    expect(fake.longReads()).toBe(0);
    fake.timed('price.queryCached', () => {
      mono.advance(1001);
    });
    expect(fake.longReads()).toBe(1);
    expect(warned).toEqual([
      { obj: { query: 'price.queryCached', ms: 1001 }, msg: 'store long read' },
    ]);
    fake.close();

    const dir = mkdtempSync(join(tmpdir(), 'ew-s5-ac48-'));
    const path = join(dir, 'state-poe2.db');
    const writeDb = new Database(path);
    try {
      // The seed is not what is judged: a journal would write each of its pages twice.
      writeDb.pragma('journal_mode = OFF');
      writeDb.pragma('synchronous = OFF');
      const applied = applyMigrations(writeDb, M1_FOLDERS, { nowMs: () => 0, logger: silent });
      expect(applied.ok).toBe(true);
      const seed = await seedGrowth(writeDb, DAYS, realClocks());
      expect(seed.asks).toBe(DAYS * 300);
      expect(seed.listingRows).toBe(DAYS * 6000);

      // R1's pragmas: the production writer connection beside the reads.
      writeDb.pragma('journal_mode = WAL');
      writeDb.pragma('synchronous = NORMAL');
      const opened = openReadConnection(path, realClocks(), silent);
      const conn = opened.ok ? opened.value : fail(`read connection: ${opened.error.detail}`);
      try {
        expect(conn.db.readonly).toBe(true);
        expect(conn.db.pragma('query_only', { simple: true })).toBe(1);
        const trade = createTradeStore({ readDb: conn.db });
        const meta = createMeta({
          db: writeDb,
          reader: conn.db,
          writer: {
            submit: async () => Promise.resolve(noWrite),
            submitDurable: async () => Promise.resolve(noWrite),
          },
          clocks: realClocks(),
          logger: silent,
        });
        const durations = new Map<string, number>();
        const measure = <T>(name: string, read: () => T): T => {
          const start = realMonoMs();
          const value = conn.timed(name, read);
          durations.set(name, realMonoMs() - start);
          return value;
        };

        const cached = measure('price.queryCached', () =>
          queryCached(
            conn.db,
            {
              league: seed.league,
              rung0Hash: seed.rung0Hash,
              windowMs: WINDOW_48H_MS,
              rulesV: seed.rulesV,
              ownKey: seed.ownKey,
            },
            NOON_26,
          ),
        );
        const listings = measure('trade.listingsOf', () =>
          trade.listingsOf(seed.league, seed.queryIds),
        );
        const stored = measure('meta.get', () => meta.get(seed.metaKey));
        const replay: unknown = measure('price.replaySource', () =>
          conn.db.prepare('SELECT * FROM price_checks WHERE id = ?').get(seed.askRowId),
        );

        expect(cached.ok && cached.value !== null).toBe(true);
        expect(listings.ok ? listings.value.length : -1).toBe(20);
        expect(stored.ok && stored.value !== null).toBe(true);
        expect(replay).toMatchObject({ id: seed.askRowId, kind: 'run' });
        expect([...durations.keys()]).toHaveLength(4);
        for (const [name, ms] of durations) {
          expect({ name, under: ms < LONG_READ_MS }).toEqual({ name, under: true });
        }
        expect(conn.longReads()).toBe(0);
      } finally {
        conn.close();
      }
    } finally {
      writeDb.close();
      rmSync(dir, { recursive: true, force: true });
    }
    // A hang guard: 1.8 s alone, some nine times that beside the workers of a whole run.
  }, 60_000);
});
