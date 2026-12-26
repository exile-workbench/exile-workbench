// @layer module. S25 R3-R5, R9 (AC2, AC3, AC12): a second openStore shares the first one's daemon.lock and settings, closes first, and a failed shared open never holds the holder's close.
// eslint-disable-next-line no-restricted-imports -- the test builds temp data dirs and spies on the settings file's fs calls (AC2)
import fs, { mkdtempSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- the test waits on real macrotasks for the holder's close to stay pending
import { setImmediate as onMacrotask } from 'node:timers';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../testing/fake-clocks.ts';
import { openTestStorePair } from '../testing/create-test-store.ts';
import { M1_FOLDERS } from '../testing/migrated-db.ts';
import { realMacrotask } from '../testing/real-macrotask.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import { acquireLock } from './lock.ts';
import { openStore, type OpenedStore, type StoreOpenOptions } from './open.ts';

const SETTINGS_FILE = 'settings.json';
// The fs calls the settings adapter makes (settings/atomic-write.ts).
const SETTINGS_FS = [
  'readFileSync',
  'writeFileSync',
  'renameSync',
  'openSync',
  'mkdirSync',
] as const;
// Timers this long (the store's size refresh) never fire here: each test ends long before.
const HELD_TIMER_MS = 1000;

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const fixedClocks = (): StoreClocks =>
  fakeStoreClocks(new FakeWallClock(1_761_000_000_000), new FakeMonoClock());

/** Monotonic time moves by each short timer, which fires on the next microtask: the lock's retry window runs out at once. */
const retryClocks = (): StoreClocks => {
  const state = { now: 0 };
  return {
    nowMs: () => 1_761_000_000_000 + state.now,
    monoMs: () => state.now,
    yieldMacrotask: realMacrotask,
    setTimeout: (fn, ms) => {
      if (ms >= HELD_TIMER_MS) {
        return () => undefined;
      }
      state.now += ms;
      queueMicrotask(fn);
      return () => undefined;
    },
  };
};

const optionsFor = (
  dataDir: string,
  game: StoreOpenOptions['game'],
  clocks: StoreClocks = fixedClocks(),
): StoreOpenOptions => ({
  dataDir,
  game,
  migrations: M1_FOLDERS,
  clocks,
  logger: silent,
  settingsSchemas: { pricing: z.object({ refresh: z.boolean() }) },
});

const sharedFrom = (holder: OpenedStore): NonNullable<StoreOpenOptions['shared']> => ({
  lock: holder.heldLock(),
  settings: holder.settingsHandle(),
});

/** daemon.lock is held by someone: one try, the window spent at once (monoMs jumps 10000 ms per read). */
const lockIsHeld = async (dataDir: string): Promise<boolean> => {
  const state = { now: 0 };
  const clock = {
    monoMs: () => (state.now += 10_000),
    sleep: async () => Promise.resolve(),
  };
  const lock = await acquireLock({ dataDir, clock });
  if (lock.ok) {
    lock.value.release();
  }
  return !lock.ok && lock.error.code === 'store.locked';
};

/** Every path argument the settings adapter's fs calls get, until the test ends. */
const spySettingsFs = (): { readonly paths: string[] } => {
  const paths: string[] = [];
  for (const name of SETTINGS_FS) {
    const original: unknown = Reflect.get(fs, name);
    if (typeof original === 'function') {
      Reflect.set(fs, name, (...args: unknown[]): unknown => {
        if (typeof args[0] === 'string') {
          paths.push(args[0]);
        }
        const result: unknown = Reflect.apply(original, fs, args);
        return result;
      });
      onTestFinished(() => {
        Reflect.set(fs, name, original);
        syncBuiltinESMExports();
      });
    }
  }
  syncBuiltinESMExports();
  return { paths };
};

const settingsPaths = (paths: readonly string[]): readonly string[] =>
  paths.filter((path) => basename(path).startsWith(SETTINGS_FILE));

/** The file each Database.close call closed, by its role: consecutive repeats folded. */
const closeOrder = (contexts: readonly unknown[]): readonly string[] => {
  const roles: string[] = [];
  for (const self of contexts) {
    const name = self instanceof Database ? basename(self.name) : '';
    const role =
      {
        'state-poe1.db': 'shared close',
        'state-poe2.db': 'holder close',
        'daemon.lock': 'lock release',
      }[name] ?? null;
    if (role !== null && roles.at(-1) !== role) {
      roles.push(role);
    }
  }
  return roles;
};

const flushMacrotasks = async (): Promise<void> => {
  for (let n = 0; n < 5; n += 1) {
    await new Promise<void>((resolve) => {
      onMacrotask(resolve);
    });
  }
};

describe('shared open', () => {
  const made: string[] = [];
  const opened: OpenedStore[] = [];

  const tempDataDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-store-shared-'));
    made.push(dir);
    return dir;
  };

  const openOk = async (options: StoreOpenOptions): Promise<OpenedStore> => {
    const store = await openStore(options);
    if (!store.ok) {
      throw new Error(`open failed: ${store.error.code} ${store.error.detail}`);
    }
    opened.unshift(store.value);
    return store.value;
  };

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a poe1 open with the poe2 store's heldLock and settingsHandle succeeds with no settings fs call, and a third poe1 open without shared answers store.locked", async () => {
    const dataDir = tempDataDir();
    const spy = spySettingsFs();
    const holder = await openOk(optionsFor(dataDir, 'poe2'));
    // Positive control: the holder's open read settings.json through the spied calls.
    expect(settingsPaths(spy.paths)).toContain(join(dataDir, SETTINGS_FILE));
    spy.paths.splice(0);

    const shared = await openOk({ ...optionsFor(dataDir, 'poe1'), shared: sharedFrom(holder) });

    expect(settingsPaths(spy.paths)).toEqual([]);
    expect(shared.meta.get('store_game')).toEqual({ ok: true, value: 'poe1' });
    expect(shared.settingsHandle()).toBe(holder.settingsHandle());
    expect(shared.heldLock()).toBe(holder.heldLock());
    const third = await openStore(optionsFor(dataDir, 'poe1', retryClocks()));
    expect(third.ok ? 'ok' : third.error.code).toBe('store.locked');
  });
});

describe('shared close', () => {
  const made: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the holder's close releases the lock only after the shared store closed, in the order shared close, holder close, lock release, and a second close of each answers the same promise", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-shared-'));
    made.push(dataDir);
    const holderOpen = await openStore(optionsFor(dataDir, 'poe2'));
    if (!holderOpen.ok) {
      throw new Error(holderOpen.error.detail);
    }
    const holder = holderOpen.value;
    const sharedOpen = await openStore({
      ...optionsFor(dataDir, 'poe1'),
      shared: sharedFrom(holder),
    });
    if (!sharedOpen.ok) {
      throw new Error(sharedOpen.error.detail);
    }
    const shared = sharedOpen.value;
    const close = vi.spyOn(Database.prototype, 'close');
    const settled: string[] = [];

    const holderClosing = holder.close().then(() => settled.push('holder'));
    await flushMacrotasks();
    expect(settled).toEqual([]);
    expect(closeOrder(close.mock.contexts)).toEqual([]);
    expect(await lockIsHeld(dataDir)).toBe(true);
    // The probe closes its own daemon.lock connection: the order counts from here.
    close.mockClear();
    const sharedClosing = shared.close().then(() => settled.push('shared'));
    const again = [holder.close(), shared.close()];
    await Promise.all([holderClosing, sharedClosing, ...again]);

    expect(settled).toEqual(['shared', 'holder']);
    expect(closeOrder(close.mock.contexts)).toEqual([
      'shared close',
      'holder close',
      'lock release',
    ]);
    const lockCloses = close.mock.contexts.filter(
      (self) => self instanceof Database && basename(self.name) === 'daemon.lock',
    );
    expect(lockCloses).toHaveLength(1);
    expect(await lockIsHeld(dataDir)).toBe(false);
  });
});

describe('shared open during the holder close', () => {
  const made: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a shared open in flight when the holder's close begins closes what it opened and answers store.locked, and the holder's close settles and releases the lock", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-shared-'));
    made.push(dataDir);
    const holderOpen = await openStore(optionsFor(dataDir, 'poe2'));
    if (!holderOpen.ok) {
      throw new Error(holderOpen.error.detail);
    }
    const holder = holderOpen.value;
    const close = vi.spyOn(Database.prototype, 'close');

    // W1: a signal's stop lands while the start's PoE1 open runs, before its close joins the stack.
    const sharedOpening = openStore({ ...optionsFor(dataDir, 'poe1'), shared: sharedFrom(holder) });
    const holderClosing = holder.close();
    const answered = await sharedOpening;
    if (answered.ok) {
      // Without the fix nobody closes it: closed here so the holder's close can settle and the test ends.
      await answered.value.close();
    }
    await holderClosing;

    expect(answered.ok ? 'ok' : answered.error.code).toBe('store.locked');
    expect(closeOrder(close.mock.contexts)).toEqual([
      'shared close',
      'holder close',
      'lock release',
    ]);
    expect(await lockIsHeld(dataDir)).toBe(false);
  });
});

describe('test store pair', () => {
  const made: string[] = [];

  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('openTestStorePair opens poe2 holding the lock and poe1 sharing it, and its close frees the lock', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-pair-'));
    made.push(dataDir);

    const pair = await openTestStorePair(dataDir, { folders: M1_FOLDERS });

    expect(pair.poe2.meta.get('store_game')).toEqual({ ok: true, value: 'poe2' });
    expect(pair.poe1.meta.get('store_game')).toEqual({ ok: true, value: 'poe1' });
    expect(pair.poe1.heldLock()).toBe(pair.poe2.heldLock());
    await pair.close();
    expect(await lockIsHeld(dataDir)).toBe(false);
  });
});

describe('shared open failure', () => {
  const made: string[] = [];

  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a poe1 shared open of a file stamped poe2 answers store.wrong_game and deregisters, and the poe2 holder's close settles and releases the lock with no wait on it", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-shared-'));
    made.push(dataDir);
    const planted = new Database(join(dataDir, 'state-poe1.db'));
    planted.exec(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL) STRICT, WITHOUT ROWID; INSERT INTO meta VALUES ('store_game', 'poe2', 0);",
    );
    planted.close();
    const holderOpen = await openStore(optionsFor(dataDir, 'poe2'));
    if (!holderOpen.ok) {
      throw new Error(holderOpen.error.detail);
    }
    const holder = holderOpen.value;

    const refused = await openStore({ ...optionsFor(dataDir, 'poe1'), shared: sharedFrom(holder) });
    await holder.close();

    expect(refused.ok ? 'ok' : refused.error.code).toBe('store.wrong_game');
    expect(await lockIsHeld(dataDir)).toBe(false);
  });
});
