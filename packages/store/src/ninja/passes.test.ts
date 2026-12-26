// @layer module (SQLite is the subject: an in-memory database migrated from the real migration files). S8 R10: the ninja_passes table, its insert through the writer and its newest read.
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import type { MigrationFolder } from '../migrations.ts';
import { createWriter } from '../writer/writer.ts';
import * as passes from './passes.ts';
import { createNinjaStore, type NinjaPassInsert, type NinjaStore } from './passes.ts';

const NOW = Date.UTC(2026, 9, 28, 12, 0, 0);
const NINJA_FOLDER = {
  module: 'ninja',
  dir: fileURLToPath(
    new URL('../../../../apps/daemon/src/modules/ninja/migrations', import.meta.url),
  ),
} as const satisfies MigrationFolder;
const FOLDERS = [...M1_FOLDERS, NINJA_FOLDER] as const satisfies readonly MigrationFolder[];
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const pass = (overrides: Partial<NinjaPassInsert>): NinjaPassInsert => ({
  league: 'Dawn of the Hunt',
  ts: NOW,
  first_download_ms: NOW - 5_000,
  currency_sha256: 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1',
  divine_chaos: 412.5,
  exalted_per_divine: 380,
  types: '["Currency"]',
  missing: '[]',
  parts: '{}',
  prices_v: 1,
  prices: '{"v":1}',
  payload: '{"v":1}',
  ...overrides,
});

type Harness = {
  readonly db: Database.Database;
  readonly ninja: NinjaStore;
  readonly names: string[];
  readonly mono: FakeMonoClock;
  readonly insert: (row: NinjaPassInsert) => ReturnType<NinjaStore['insertPass']>;
};

const harness = (options: { readonly readDb?: Database.Database } = {}): Harness => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const db = migratedMemoryDb(FOLDERS);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({ db, appender, clocks, logger: silent });
  const names: string[] = [];
  const ninja = createNinjaStore({
    writer,
    readDb: options.readDb ?? db,
    timed: (name, read) => {
      names.push(name);
      return read();
    },
  });
  return {
    db,
    ninja,
    names,
    mono,
    insert: async (row) => {
      const result = ninja.insertPass(row);
      await mono.advanceAsync(0);
      return result;
    },
  };
};

describe('ninja passes', () => {
  it('the migration makes the STRICT table with its index', () => {
    const db = migratedMemoryDb(FOLDERS);

    const table: unknown = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ninja_passes'")
      .pluck()
      .get();
    const columns = db
      .prepare('SELECT name, type, "notnull", pk FROM pragma_table_info(\'ninja_passes\')')
      .all();
    const index = db
      .prepare(
        'SELECT name, "desc" FROM pragma_index_xinfo(\'ninja_passes_league_ts_id_idx\') WHERE key = 1',
      )
      .all();

    expect(String(table)).toMatch(/\)\s*STRICT$/);
    expect(columns).toEqual([
      { name: 'id', type: 'INTEGER', notnull: 0, pk: 1 },
      { name: 'league', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'ts', type: 'INTEGER', notnull: 1, pk: 0 },
      { name: 'first_download_ms', type: 'INTEGER', notnull: 1, pk: 0 },
      { name: 'currency_sha256', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'divine_chaos', type: 'REAL', notnull: 1, pk: 0 },
      { name: 'exalted_per_divine', type: 'REAL', notnull: 1, pk: 0 },
      { name: 'types', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'missing', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'parts', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'prices_v', type: 'INTEGER', notnull: 1, pk: 0 },
      { name: 'prices', type: 'TEXT', notnull: 1, pk: 0 },
      { name: 'payload', type: 'TEXT', notnull: 1, pk: 0 },
    ]);
    expect(index).toEqual([
      { name: 'league', desc: 0 },
      { name: 'ts', desc: 1 },
      { name: 'id', desc: 1 },
    ]);
  });

  it('insertPass goes through the writer and returns the rowid once its batch commits', async () => {
    const h = harness();
    const settled: string[] = [];

    const first = h.ninja.insertPass(pass({ ts: NOW }));
    first
      .then(() => {
        settled.push('first');
      })
      .catch(() => undefined);
    await Promise.resolve();
    const rowsBeforeBatch: unknown = h.db
      .prepare('SELECT count(*) FROM ninja_passes')
      .pluck()
      .get();
    const settledBeforeBatch = [...settled];
    await h.mono.advanceAsync(0);
    const second = await h.insert(pass({ ts: NOW + 1 }));

    expect(rowsBeforeBatch).toBe(0);
    expect(settledBeforeBatch).toEqual([]);
    expect(settled).toEqual(['first']);
    expect(await first).toEqual({ ok: true, value: { id: 1 } });
    expect(second).toEqual({ ok: true, value: { id: 2 } });
    expect(h.db.prepare('SELECT id, ts FROM ninja_passes ORDER BY id').all()).toEqual([
      { id: 1, ts: NOW },
      { id: 2, ts: NOW + 1 },
    ]);
  });

  it('a rejected op is Err StoreWriteError', async () => {
    const h = harness();
    // STRICT refuses a TEXT in a REAL column: the database rejects the op (S5 R7).
    const bad: NinjaPassInsert = Object.assign(pass({}), { divine_chaos: 'many' });

    const result = await h.insert(bad);

    expect(result.ok).toBe(false);
    expect(result.ok ? null : result.error.code).toBe('store.write');
    expect(h.db.prepare('SELECT count(*) FROM ninja_passes').pluck().get()).toBe(0);
  });

  it('newest(league, n) is ts DESC then id DESC per league and a failing read is Err StoreReadError', async () => {
    const h = harness();
    await h.insert(pass({ ts: NOW }));
    await h.insert(pass({ ts: NOW + 10 }));
    await h.insert(pass({ league: 'Standard', ts: NOW + 20 }));
    await h.insert(pass({ ts: NOW + 10, divine_chaos: 500 }));
    await h.insert(pass({ ts: NOW - 10 }));

    const two = h.ninja.newest('Dawn of the Hunt', 2);
    const all = h.ninja.newest('Dawn of the Hunt', 7);
    // The order is the query's, not the index scan's: without the index the tiebreak must still hold.
    h.db.exec('DROP INDEX ninja_passes_league_ts_id_idx');
    const unindexed = h.ninja.newest('Dawn of the Hunt', 7);
    const broken = harness({ readDb: new Database(':memory:') }).ninja.newest(
      'Dawn of the Hunt',
      1,
    );

    expect(two.ok ? two.value.map((row) => [row.id, row.ts]) : two).toEqual([
      [4, NOW + 10],
      [2, NOW + 10],
    ]);
    expect(all.ok ? all.value.map((row) => row.id) : all).toEqual([4, 2, 1, 5]);
    expect(unindexed.ok ? unindexed.value.map((row) => row.id) : unindexed).toEqual([4, 2, 1, 5]);
    expect(two.ok ? two.value[0] : two).toEqual({
      id: 4,
      ...pass({ ts: NOW + 10, divine_chaos: 500 }),
    });
    expect(h.names).toEqual(['ninja.newest', 'ninja.newest', 'ninja.newest']);
    expect(broken.ok).toBe(false);
    expect(broken.ok ? null : broken.error.code).toBe('store.read');
  });

  it('the module has no delete and no update method (the cold move rides inside insertPass)', () => {
    const h = harness();

    expect(Object.keys(h.ninja)).toEqual(['insertPass', 'newest', 'payloadOf']);
    expect(Object.keys(passes)).toEqual(['createNinjaStore']);
  });
});

describe('ninja store', () => {
  it("payloadOf answers the row's payload, '' for a moved row and null for an unknown id", async () => {
    const h = harness();
    for (let i = 0; i < 8; i += 1) {
      await h.insert(pass({ ts: NOW + i, payload: `{"pass":${String(i + 1)}}` }));
    }

    expect(h.ninja.payloadOf(8)).toEqual({ ok: true, value: '{"pass":8}' });
    expect(h.ninja.payloadOf(1)).toEqual({ ok: true, value: '' });
    expect(h.ninja.payloadOf(99)).toEqual({ ok: true, value: null });
    expect(h.names).toEqual(['ninja.payload-of', 'ninja.payload-of', 'ninja.payload-of']);
    const broken = harness({ readDb: new Database(':memory:') }).ninja.payloadOf(1);
    expect(broken.ok ? null : broken.error.code).toBe('store.read');
  });
});
