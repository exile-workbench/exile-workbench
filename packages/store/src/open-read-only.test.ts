// @layer module. S9 R35, AC53, AC54: openReadOnly reads a stamped state file beside a live store, refuses an absent or foreign file and writes nothing.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- AC53, AC54 build temp data dirs and hash the state file (S9 constraints)
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { M1_FOLDERS } from '../testing/migrated-db.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import { openReadOnly, openReadOnlyServing, type ReadOnlyStore } from './open-read-only.ts';
import { openStore, type Store } from './open.ts';
import { HEAVY_READS } from './read-worker/registry.ts';
import { defineHeavyRead, type HeavyReadRegistry } from './read-worker/types.ts';

const WALL_START_MS = 1_761_000_000_000;
// Timers this long (the 30000 ms size refresh) never fire here: the tests end long before.
const HELD_TIMER_MS = 1000;

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

// Monotonic time moves only when a timer is set, short timers fire on the next macrotask.
const fakeClocks = (): StoreClocks => {
  const state = { now: 0 };
  return {
    nowMs: () => WALL_START_MS + state.now,
    monoMs: () => state.now,
    yieldMacrotask: async () =>
      new Promise<void>((resolve) => {
        onMacrotask(resolve);
      }),
    setTimeout: (fn, ms) => {
      if (ms >= HELD_TIMER_MS) {
        return () => undefined;
      }
      const timer = { live: true };
      state.now += ms;
      onMacrotask(() => {
        if (timer.live) {
          fn();
        }
      });
      return () => {
        timer.live = false;
      };
    },
  };
};

const MetaRowsSchema = z.array(z.object({ key: z.string(), value: z.string() }));

const TEST_READS: HeavyReadRegistry = {
  ...HEAVY_READS,
  'test.meta': defineHeavyRead({
    name: 'test.meta',
    sample: { prefix: 'ac53.' },
    params: z.object({ prefix: z.string() }),
    run: (db, { prefix }) =>
      db
        .prepare('SELECT key, value FROM meta WHERE substr(key, 1, length(?)) = ? ORDER BY key')
        .all(prefix, prefix),
  }),
  'test.insert': defineHeavyRead({
    name: 'test.insert',
    sample: null,
    params: z.null(),
    run: (db) => db.prepare("INSERT INTO meta (key, value) VALUES ('ac54', 'x')").run().changes,
  }),
} as const;

const sha256 = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

describe('openReadOnly', () => {
  const made: string[] = [];
  const opened: Store[] = [];
  const readers: ReadOnlyStore[] = [];

  const tempDataDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-store-read-only-'));
    made.push(dir);
    return dir;
  };

  const openFull = async (dataDir: string): Promise<Store> => {
    const store = await openStore({
      dataDir,
      game: 'poe2',
      migrations: M1_FOLDERS,
      clocks: fakeClocks(),
      logger: silent,
      settingsSchemas: {},
    });
    if (!store.ok) {
      throw new Error(`open failed: ${store.error.code} ${store.error.detail}`);
    }
    opened.push(store.value);
    return store.value;
  };

  const openReader = (dataDir: string): ReadOnlyStore => {
    const reader = openReadOnlyServing(
      { dataDir, game: 'poe2', clocks: fakeClocks(), logger: silent },
      TEST_READS,
    );
    if (!reader.ok) {
      throw new Error(`read-only open failed: ${reader.error.code} ${reader.error.detail}`);
    }
    readers.push(reader.value);
    return reader.value;
  };

  afterEach(async () => {
    for (const reader of readers.splice(0)) {
      reader.close();
    }
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("beside an openStore store that holds daemon.lock and commits, it answers Ok, a registered read returns the committed rows and the store's next commit succeeds", async () => {
    const dataDir = tempDataDir();
    const store = await openFull(dataDir);
    await store.meta.putDurable('ac53.first', 'one');

    const reader = openReader(dataDir);
    const rows = await reader.reads.run('test.meta', { prefix: 'ac53.' });
    expect(rows.ok ? MetaRowsSchema.parse(rows.value) : rows.error).toEqual([
      { key: 'ac53.first', value: 'one' },
    ]);
    const counts = await reader.reads.run('rebuild.countsByFile', { table: 'listing_snapshots' });
    expect(counts).toEqual({ ok: true, value: [] });

    await store.meta.putDurable('ac53.second', 'two');
    expect(store.meta.get('ac53.second')).toEqual({ ok: true, value: 'two' });
    const after = await reader.reads.run('test.meta', { prefix: 'ac53.' });
    expect(after.ok ? MetaRowsSchema.parse(after.value) : after.error).toEqual([
      { key: 'ac53.first', value: 'one' },
      { key: 'ac53.second', value: 'two' },
    ]);
  });

  it("an absent file answers store.open with no new file in the data folder, a poe1 stamp answers store.wrong_game, and a test read running an INSERT answers store.read with the file's sha256 unchanged", async () => {
    const absentDir = tempDataDir();
    const absent = openReadOnly({
      dataDir: absentDir,
      game: 'poe2',
      clocks: fakeClocks(),
      logger: silent,
    });
    expect(absent.ok ? 'ok' : absent.error.code).toBe('store.open');
    expect(readdirSync(absentDir)).toEqual([]);

    const unstampedDir = tempDataDir();
    new Database(join(unstampedDir, 'state-poe2.db')).close();
    const unstamped = openReadOnly({
      dataDir: unstampedDir,
      game: 'poe2',
      clocks: fakeClocks(),
      logger: silent,
    });
    expect(unstamped.ok ? 'ok' : unstamped.error.code).toBe('store.open');

    const poe1Dir = tempDataDir();
    const poe1 = new Database(join(poe1Dir, 'state-poe2.db'));
    poe1.exec(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('store_game', 'poe1')",
    );
    poe1.close();
    const wrong = openReadOnly({
      dataDir: poe1Dir,
      game: 'poe2',
      clocks: fakeClocks(),
      logger: silent,
    });
    expect(wrong.ok ? 'ok' : wrong.error.code).toBe('store.wrong_game');

    const dataDir = tempDataDir();
    const store = await openFull(dataDir);
    await store.meta.putDurable('ac54.kept', 'yes');
    await store.close();
    opened.splice(opened.indexOf(store), 1);
    const path = join(dataDir, 'state-poe2.db');
    const before = sha256(path);

    const reader = openReader(dataDir);
    const inserted = await reader.reads.run('test.insert', null);
    expect(inserted.ok ? 'ok' : inserted.error.code).toBe('store.read');
    expect(inserted.ok ? '' : inserted.error.detail).toContain('test.insert');
    const missing = await reader.reads.run('rebuild.countsByFile', { table: 'no_such' });
    expect(missing.ok ? 'ok' : missing.error.code).toBe('store.read');
    reader.close();
    expect(sha256(path)).toBe(before);
  });
});
