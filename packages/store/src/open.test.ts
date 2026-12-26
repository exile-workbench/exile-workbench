// @layer module. S5 R1, R2, R28 / S7 R2: openStore takes daemon.lock first, judges the stamp read-only, opens WAL with the R1 pragmas, and touches no path outside its roots.
// eslint-disable-next-line no-restricted-imports -- the test builds temp data dirs, reads their files back and spies on the store's file access (AC51)
import fs, {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
// eslint-disable-next-line no-restricted-imports -- the AC51 spy wraps the promise API the archive adapter uses
import fsPromises from 'node:fs/promises';
import { once } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve, sep } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import { parseJson, type Result } from '@exile-workbench/contracts';
import { spawnTracked } from '@exile-workbench/config/testing';
import { M1_FOLDERS } from '../testing/migrated-db.ts';
import { realMacrotask } from '../testing/real-macrotask.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import { acquireLock } from './lock.ts';
import type { ArchiveAnswer } from './archive/types.ts';
import { applyMigrations, type MigrationFolder } from './migrations.ts';
import { openStore, type Store, type StoreOpenOptions } from './open.ts';

const SQLITE_HEADER = 'SQLite format 3\u0000';
const BAD_BYTES = 'not a database \u00ff\r\nline two\n';
const ICACLS = 'C:\\Windows\\System32\\icacls.exe';
const WALL_START_MS = 1_761_000_000_000;
// Timers this long (the 30000 ms size refresh) never fire here: the tests end long before.
const HELD_TIMER_MS = 1000;
// Only these take a path as their second argument too.
const TWO_PATHS: readonly string[] = ['rename', 'link', 'copyFile', 'cp'] as const;
const DB_METHODS = ['prepare', 'pragma', 'exec', 'transaction'] as const;
// One ninja answer line (S5 data ArchiveAnswer), split to keep each part on one line.
const ANSWER_HEAD = { v: 1, id: 'a1', ts: 1, durationMs: 5, game: 'poe2', origin: 'test' } as const;
const ANSWER_MID = { method: 'GET', status: 200, responseHeaders: {}, outcome: 'ok' } as const;
const ANSWER_BODY = { body: '{}', bodyBase64: null, bodyBytes: 2 } as const;
const ANSWER_URL = { url: 'https://x.invalid' } as const;

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

type Spy = {
  readonly paths: readonly string[];
  readonly dbs: ReadonlySet<Database.Database>;
  readonly stop: () => void;
};

// Wraps the named functions of `target`, calling `seen` with the name, arguments and receiver first.
const wrapAll = (
  target: object,
  keys: readonly string[],
  seen: (key: string, args: readonly unknown[], self: unknown) => void,
): (() => void)[] => {
  const undo: (() => void)[] = [];
  for (const key of keys) {
    const original: unknown = Reflect.get(target, key);
    if (typeof original === 'function') {
      const wrapped = function (this: unknown, ...args: unknown[]): unknown {
        seen(key, args, this);
        const result: unknown = Reflect.apply(original, this, args);
        return result;
      };
      if (Reflect.set(target, key, wrapped)) {
        undo.push(() => Reflect.set(target, key, original));
      }
    }
  }
  return undo;
};

const functionsOf = (target: object): string[] =>
  Object.keys(target).filter((key) => /^[a-z]/u.test(key));

// AC51: every path handed to node:fs and node:fs/promises, and every SQLite connection used, until stop().
const startSpy = (): Spy => {
  const paths: string[] = [];
  const dbs = new Set<Database.Database>();
  const onFs = (key: string, args: readonly unknown[]): void => {
    for (const arg of args.slice(0, TWO_PATHS.includes(key.replace(/Sync$/u, '')) ? 2 : 1)) {
      if (typeof arg === 'string') {
        paths.push(arg);
      }
    }
  };
  const onDb = (_key: string, _args: readonly unknown[], self: unknown): void => {
    if (self instanceof Database && !dbs.has(self)) {
      dbs.add(self);
      paths.push(self.name);
    }
  };
  const undo = [
    ...wrapAll(fs, functionsOf(fs), onFs),
    ...wrapAll(fsPromises, functionsOf(fsPromises), onFs),
    ...wrapAll(Database.prototype, DB_METHODS, onDb),
  ];
  // Named imports of node builtins follow their default object only after this call.
  syncBuiltinESMExports();
  const stop = (): void => {
    for (const restore of undo.splice(0)) {
      restore();
    }
    syncBuiltinESMExports();
  };
  // A failing test still unwraps: the spy never outlives its test.
  onTestFinished(stop);
  return { paths, dbs, stop };
};

const icacls = async (args: readonly string[]): Promise<number | null> => {
  const child = spawnTracked(ICACLS, args, { stdio: 'ignore' });
  const exit: unknown[] = await once(child, 'exit');
  const code = exit[0];
  return typeof code === 'number' ? code : null;
};

// Monotonic time moves only when a timer is set; short timers fire on the next macrotask after onSleep (count from 1).
const fakeClocks = (
  onSleep?: (count: number) => Promise<void>,
): { readonly clocks: StoreClocks; readonly sleeps: readonly number[] } => {
  const state = { now: 0 };
  const sleeps: number[] = [];
  const clocks: StoreClocks = {
    nowMs: () => WALL_START_MS + state.now,
    monoMs: () => state.now,
    yieldMacrotask: realMacrotask,
    setTimeout: (fn, ms) => {
      if (ms >= HELD_TIMER_MS) {
        return () => undefined;
      }
      const timer = { live: true };
      const count = ms > 0 ? sleeps.push(ms) : 0;
      state.now += ms;
      onMacrotask(() => {
        const before = count > 0 && onSleep !== undefined ? onSleep(count) : Promise.resolve();
        before
          .then(() => {
            if (timer.live) {
              fn();
            }
          })
          .catch(() => undefined);
      });
      return () => {
        timer.live = false;
      };
    },
  };
  return { clocks, sleeps };
};

const optionsFor = (
  dataDir: string,
  clocks: StoreClocks = fakeClocks().clocks,
  migrations: readonly MigrationFolder[] = M1_FOLDERS,
): StoreOpenOptions => ({
  dataDir,
  game: 'poe2',
  migrations,
  clocks,
  logger: silent,
  settingsSchemas: { pricing: z.object({ refresh: z.boolean() }) },
});

const codeOf = (r: Result<unknown, { readonly code: string }>): string =>
  r.ok ? 'ok' : r.error.code;

const badNames = (dir: string): string[] =>
  readdirSync(dir).filter((name) => name.startsWith('daemon.lock.bad-'));

const lockIsFree = async (dataDir: string): Promise<boolean> => {
  const lock = await acquireLock({ dataDir, clock: { monoMs: () => 0, sleep: async () => {} } });
  if (lock.ok) {
    lock.value.release();
  }
  return lock.ok;
};

const isInside = (root: string, path: string): boolean =>
  resolve(path)
    .toLowerCase()
    .startsWith(resolve(root).toLowerCase() + sep);

const isPostgresClient = (name: string): boolean =>
  name === 'pg' || name.startsWith('pg-') || name.endsWith('/pg') || name.includes('postgres');

describe('store open', () => {
  const made: string[] = [];
  const opened: Store[] = [];

  const tempDataDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-store-open-'));
    made.push(dir);
    return dir;
  };

  // Opens, expects Ok and closes the store after the test.
  const openOk = async (options: StoreOpenOptions): Promise<Store> => {
    const store = await openStore(options);
    expect(store.ok ? 'ok' : store.error.code).toBe('ok');
    if (!store.ok) {
      throw new Error(`open failed: ${store.error.code} ${store.error.detail}`);
    }
    opened.push(store.value);
    return store.value;
  };

  afterEach(async () => {
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a fresh dataDir gets state-poe2.db in WAL mode with the R1 pragmas and store_game poe2', async () => {
    const dataDir = join(tempDataDir(), 'not-yet');
    const path = join(dataDir, 'state-poe2.db');
    const spy = startSpy();

    const store = await openOk(optionsFor(dataDir));

    spy.stop();
    expect(store.health().path).toBe(path);
    expect(store.health().cleanStart).toBe(true);
    expect(store.health().quickCheck).toBe('skipped');
    expect(store.meta.get('store_game')).toEqual({ ok: true, value: 'poe2' });
    expect(store.meta.get('store_clean_shutdown')).toEqual({ ok: true, value: '0' });
    // The writer is the one read-write connection on the state file: its own pragmas.
    const writers = [...spy.dbs].filter((db) => db.name === path && !db.readonly && db.open);
    expect(writers).toHaveLength(1);
    const writer = writers[0];
    expect(writer?.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(writer?.pragma('synchronous', { simple: true })).toBe(1);
    expect(writer?.pragma('foreign_keys', { simple: true })).toBe(0);
    expect(writer?.pragma('trusted_schema', { simple: true })).toBe(0);
    expect(readFileSync(path).subarray(0, 16).toString('latin1')).toBe(SQLITE_HEADER);
  });

  it('store_game poe1 or a listing_snapshots row with no stamp is Err store.wrong_game and the file bytes are unchanged', async () => {
    const poe1Dir = tempDataDir();
    const poe1 = new Database(join(poe1Dir, 'state-poe2.db'));
    poe1.exec(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL) STRICT, WITHOUT ROWID; INSERT INTO meta VALUES ('store_game', 'poe1', 0);",
    );
    poe1.close();
    const populatedDir = tempDataDir();
    const populated = new Database(join(populatedDir, 'state-poe2.db'));
    expect(applyMigrations(populated, M1_FOLDERS, { nowMs: () => 0, logger: silent }).ok).toBe(
      true,
    );
    populated.exec(
      "INSERT INTO listing_snapshots (ts, league, listing_id, origin, flags, mod_lines, archive_file, archive_offset, archive_length, result_index) VALUES (1, 'Standard', 'l1', 'panel', '[]', '[]', 'trade2-fetch/2026-10-25.jsonl', 0, 10, 0);",
    );
    populated.close();

    for (const dataDir of [poe1Dir, populatedDir]) {
      const path = join(dataDir, 'state-poe2.db');
      const before = readFileSync(path);

      const refused = await openStore(optionsFor(dataDir));

      expect(codeOf(refused)).toBe('store.wrong_game');
      expect(readFileSync(path).equals(before)).toBe(true);
      expect(existsSync(`${path}-wal`)).toBe(false);
      expect(await lockIsFree(dataDir)).toBe(true);
    }
  });

  it('an unstamped file with empty tables is stamped poe2', async () => {
    const dataDir = tempDataDir();
    const empty = new Database(join(dataDir, 'state-poe2.db'));
    expect(applyMigrations(empty, M1_FOLDERS, { nowMs: () => 0, logger: silent }).ok).toBe(true);
    empty.close();

    const store = await openOk(optionsFor(dataDir));

    expect(store.meta.get('store_game')).toEqual({ ok: true, value: 'poe2' });
  });

  it('the dependency list names no PostgreSQL client and a file-access spy sees no path outside the temp root', async () => {
    const manifest = parseJson(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
      z.object({
        dependencies: z.record(z.string(), z.string()),
        devDependencies: z.record(z.string(), z.string()),
      }),
      'package.json',
    );
    expect(manifest.ok).toBe(true);
    if (!manifest.ok) {
      return;
    }
    const { dependencies, devDependencies } = manifest.value;
    // R28: at runtime only better-sqlite3, kysely and zod, beside the workspace contracts, and S18 R28's @duckdb/node-api.
    expect(Object.keys(dependencies).sort((a, b) => (a < b ? -1 : Number(a > b)))).toEqual([
      '@duckdb/node-api',
      '@exile-workbench/contracts',
      'better-sqlite3',
      'kysely',
      'zod',
    ]);
    const all = [...Object.keys(dependencies), ...Object.keys(devDependencies)];
    expect(all.filter(isPostgresClient)).toEqual([]);
    const root = tempDataDir();
    const folders = M1_FOLDERS.map((folder) => {
      const dir = join(root, 'migrations', folder.module);
      cpSync(folder.dir, dir, { recursive: true });
      return { module: folder.module, dir };
    });
    const dataDir = join(root, 'data');
    const spy = startSpy();

    const store = await openStore(optionsFor(dataDir, fakeClocks().clocks, folders));
    expect(store.ok).toBe(true);
    if (store.ok) {
      const signal = new AbortController().signal;
      const answer: ArchiveAnswer = {
        ...ANSWER_HEAD,
        ...ANSWER_MID,
        ...ANSWER_BODY,
        ...ANSWER_URL,
      };
      expect((await store.value.archive.appendAnswer('ninja', answer, signal)).ok).toBe(true);
      expect((await store.value.settings.update('pricing', { refresh: true })).ok).toBe(true);
      await store.value.meta.putDurable('bank_snapshot:spy', 'v');
      await store.value.close();
    }
    spy.stop();

    // Positive control: the spy saw the store's own files through each door.
    expect(spy.paths).toContain(join(dataDir, 'state-poe2.db'));
    expect(spy.paths).toContain(join(dataDir, 'daemon.lock'));
    expect(spy.paths.some((path) => path.endsWith('settings.json.tmp'))).toBe(true);
    expect(spy.paths.some((path) => path.endsWith('.jsonl'))).toBe(true);
    expect(spy.paths.filter((path) => !isInside(root, path))).toEqual([]);
  });

  it('a settings file that fails its schema is store.settings, the file untouched and the lock free', async () => {
    const dataDir = tempDataDir();
    const settingsPath = join(dataDir, 'settings.json');
    const text = '{ "v": 1, "pricing": { "refresh": "yes" } }';
    writeFileSync(settingsPath, text);

    expect(codeOf(await openStore(optionsFor(dataDir)))).toBe('store.settings');
    expect(readFileSync(settingsPath, 'utf8')).toBe(text);
    expect(await lockIsFree(dataDir)).toBe(true);
  });

  it('a non-database daemon.lock is closed, renamed to daemon.lock.bad-<ts> and the open succeeds', async () => {
    const dataDir = tempDataDir();
    writeFileSync(join(dataDir, 'daemon.lock'), BAD_BYTES, 'latin1');

    await openOk(optionsFor(dataDir));

    const bad = badNames(dataDir);
    expect(bad).toHaveLength(1);
    expect(bad[0]).toMatch(/^daemon\.lock\.bad-\d+$/);
    expect(readFileSync(join(dataDir, bad[0] ?? ''), 'latin1')).toBe(BAD_BYTES);
    expect(readFileSync(join(dataDir, 'daemon.lock'), 'latin1').slice(0, 16)).toBe(SQLITE_HEADER);
    expect(existsSync(join(dataDir, 'state-poe2.db'))).toBe(true);
  });

  it('a taken daemon.lock.bad-<ts> name is never replaced: the bad lock goes to the next free name', async () => {
    const dataDir = tempDataDir();
    const lockPath = join(dataDir, 'daemon.lock');
    writeFileSync(lockPath, BAD_BYTES, 'latin1');
    utimesSync(lockPath, 1_700_000_000, 1_700_000_000);
    const earlier = join(dataDir, 'daemon.lock.bad-1700000000000');
    writeFileSync(earlier, 'an earlier bad lock', 'latin1');

    await openOk(optionsFor(dataDir));

    expect(readFileSync(earlier, 'latin1')).toBe('an earlier bad lock');
    expect(readFileSync(`${earlier}-1`, 'latin1')).toBe(BAD_BYTES);
  });

  it('a lock held by a live open is store.locked, nothing is renamed and the holder keeps it', async () => {
    const dataDir = tempDataDir();
    const first = await openOk(optionsFor(dataDir));
    const lockBefore = readFileSync(join(dataDir, 'daemon.lock'));

    expect(codeOf(await openStore(optionsFor(dataDir)))).toBe('store.locked');
    expect(badNames(dataDir)).toEqual([]);
    expect(readFileSync(join(dataDir, 'daemon.lock')).equals(lockBefore)).toBe(true);
    await first.close();
    await openOk(optionsFor(dataDir));
  });

  it('a held lock is retried every 250 ms and is store.locked once 10000 monotonic ms have passed', async () => {
    const dataDir = tempDataDir();
    await openOk(optionsFor(dataDir));
    const waiting = fakeClocks();

    expect(codeOf(await openStore(optionsFor(dataDir, waiting.clocks)))).toBe('store.locked');
    // Tries at 0, 250, ..., 10000 ms: 41 tries, 40 sleeps of 250 ms in between.
    expect(waiting.sleeps).toEqual(Array.from({ length: 40 }, () => 250));
  });

  it('a lock freed after the third retry opens on the next try', async () => {
    const dataDir = tempDataDir();
    const first = await openOk(optionsFor(dataDir));
    const freeing = fakeClocks(async (count) => {
      if (count === 3) {
        await first.close();
      }
    });

    await openOk(optionsFor(dataDir, freeing.clocks));

    // The lock retry's three sleeps, and no other short timer of the open.
    expect(freeing.sleeps).toEqual([250, 250, 250]);
  });

  it('a data dir that cannot be created is store.data_dir', async () => {
    const dataDir = join(tempDataDir(), 'taken');
    writeFileSync(dataDir, 'a file where the folder should be');

    expect(codeOf(await openStore(optionsFor(dataDir)))).toBe('store.data_dir');
  });

  it('a data dir that cannot be written is store.data_dir', async () => {
    const dataDir = tempDataDir();
    const user = userInfo().username;
    expect(await icacls([dataDir, '/deny', `${user}:(OI)(CI)(W)`])).toBe(0);
    try {
      expect(codeOf(await openStore(optionsFor(dataDir)))).toBe('store.data_dir');
    } finally {
      expect(await icacls([dataDir, '/remove:d', user])).toBe(0);
    }
  });

  it('close twice is safe and frees the lock', async () => {
    const dataDir = tempDataDir();
    const first = await openOk(optionsFor(dataDir));

    await first.close();
    await first.close();

    await openOk(optionsFor(dataDir));
  });

  it('a failed state open is store.open and leaves no lock behind', async () => {
    const dataDir = tempDataDir();
    mkdirSync(join(dataDir, 'state-poe2.db'));

    expect(codeOf(await openStore(optionsFor(dataDir)))).toBe('store.open');

    rmSync(join(dataDir, 'state-poe2.db'), { recursive: true });
    await openOk(optionsFor(dataDir));
  });

  it('a handed migration folder that cannot be read refuses the open and frees the lock', async () => {
    const dataDir = tempDataDir();
    const missing = [...M1_FOLDERS, { module: 'ninja', dir: join(dataDir, 'no-such-folder') }];

    const failed = await openStore(optionsFor(dataDir, fakeClocks().clocks, missing));

    expect(codeOf(failed)).toBe('store.open');
    await openOk(optionsFor(dataDir));
  });
});
