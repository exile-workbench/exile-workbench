// openStore (S5 R1-R3, R19, R22, R28, S25 R1-R5): daemon.lock first (or the holder's, shared), a read-only stamp check, then migrate, stamp, settings, the read connection, the archive and the Store; a failed open releases what it took.
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { Game, Result } from '@exile-workbench/contracts';
import type { z } from 'zod';
import { createNodeArchiveFs } from './archive/node-fs.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import {
  DurableSettingSchema,
  readDurableFull,
  STORE_SETTINGS_SECTION,
} from './durable-setting.ts';
import type { StoreOpenError } from './errors.ts';
import {
  acquireLock,
  shareLock,
  type Enlisted,
  type HeldLock,
  type Lock,
  type StoreClock,
} from './lock.ts';
import { applyMigrations, type MigrationFolder } from './migrations.ts';
import { runQuickCheck, type QuickCheckRun } from './quick-check.ts';
import { openReadConnection } from './read-conn.ts';
import type { Deriver, DerivedRow } from './rebuild/deriver.ts';
import { DERIVERS } from './rebuild/derivers.ts';
import { nodeSettingsFs } from './settings/atomic-write.ts';
import { loadSettings, type Settings } from './settings/settings.ts';
import { checkGame, stampOpen, type GameCheck } from './store-game.ts';
import { assembleStore, type Store as AssembledStore } from './store.ts';

/** The Store object (store.ts), named here for index.ts. */
export type Store = AssembledStore;

/** What openStore answers (S25 R4): the Store, and the lock and settings a second open shares. */
export type OpenedStore = Store & {
  /** The held daemon.lock: the holder's own, or the holder's for a store opened with `shared`. */
  readonly heldLock: () => HeldLock;
  readonly settingsHandle: () => Settings;
};

/** S25 R3: a second open on the first one's lock and settings, never its own. */
type SharedOpen = { readonly lock: HeldLock; readonly settings: Settings };

export type StoreOpenOptions = {
  readonly dataDir: string;
  readonly game: Game;
  /** S25 R3: absent = this open takes daemon.lock and loads settings.json itself. */
  readonly shared?: SharedOpen;
  /** The registry's ordered list, the store's own folder first (R3). */
  readonly migrations: readonly MigrationFolder[];
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  /** Each module's settings section schema (R22). */
  readonly settingsSchemas: Readonly<Record<string, z.ZodType>>;
  /** R19's check after an unclean start. Defaults to the real PRAGMA quick_check (AC39 injects a fake). */
  readonly quickCheck?: QuickCheckRun;
  /** S9 R18: the read worker entry, handed in by the composition root. Absent: heavy reads in this thread. */
  readonly readWorkerUrl?: URL;
  /** S9 R29: the tail repair after an unclean start, default true (false for --rebuild repair). */
  readonly tailRepair?: boolean;
  /** Default DERIVERS. */
  readonly derivers?: readonly Deriver<DerivedRow>[];
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const openFailed = (path: string, error: unknown): Result<never, StoreOpenError> => ({
  ok: false,
  error: { code: 'store.open', detail: `${path}: ${messageOf(error)}` },
});

/** The lock retry's clock over the injected timers: `sleep` is a `setTimeout`. */
const lockClock = (clocks: StoreClocks): StoreClock => ({
  monoMs: clocks.monoMs,
  sleep: async (ms) =>
    new Promise<void>((resolve) => {
      clocks.setTimeout(resolve, ms);
    }),
});

type Opened = { readonly db: Database.Database; readonly cleanStart: boolean };

/** R1, R3: read-write with the R1 pragmas, the handed migrations, the stamp and the clean flag. */
const openState = async (
  path: string,
  check: GameCheck,
  opts: StoreOpenOptions,
): Promise<Result<Opened, StoreOpenError>> => {
  let db: Database.Database | undefined;
  try {
    db = new Database(path);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = OFF');
    db.pragma('trusted_schema = OFF');
    const migrated = applyMigrations(db, opts.migrations, {
      nowMs: opts.clocks.nowMs,
      logger: opts.logger,
    });
    if (!migrated.ok) {
      db.close();
      return {
        ok: false,
        error: {
          code:
            migrated.error.code === 'store.migration_edited' ? migrated.error.code : 'store.open',
          detail: migrated.error.detail,
        },
      };
    }
    const stamped = await stampOpen(db, check, opts);
    if (!stamped.ok) {
      db.close();
      return stamped;
    }
    return { ok: true, value: { db, cleanStart: stamped.value } };
  } catch (error) {
    db?.close();
    return openFailed(path, error);
  }
};

type OpenedSettings = { readonly settings: Settings; readonly durableFull: boolean };

/** R22: settings.json loaded with the store's own section, for an open that holds its own lock. */
const loadOwnSettings = (opts: StoreOpenOptions): Result<Settings, StoreOpenError> => {
  const settings = loadSettings({
    dataDir: opts.dataDir,
    schemas: { ...opts.settingsSchemas, [STORE_SETTINGS_SECTION]: DurableSettingSchema },
    fs: nodeSettingsFs,
    clocks: opts.clocks,
    logger: opts.logger,
  });
  return settings.ok
    ? settings
    : { ok: false, error: { code: 'store.settings', detail: settings.error.detail } };
};

/**
 * R22's settings with the store's own section (S9 R30): durableFull is read once here, a later update
 * does not switch it. A shared open (S25 R3) takes the holder's object and never touches the file.
 */
const openSettings = (
  opts: StoreOpenOptions,
  path: string,
): Result<OpenedSettings, StoreOpenError> => {
  const settings: Result<Settings, StoreOpenError> =
    opts.shared === undefined ? loadOwnSettings(opts) : { ok: true, value: opts.shared.settings };
  if (!settings.ok) {
    return settings;
  }
  try {
    const durableFull = readDurableFull(settings.value.read());
    return { ok: true, value: { settings: settings.value, durableFull } };
  } catch (error) {
    return openFailed(path, error);
  }
};

/** Everything after the lock. Every failure closes what this step opened, the caller frees the lock. */
const openUnderLock = async (opts: StoreOpenOptions): Promise<Result<Store, StoreOpenError>> => {
  const { dataDir, clocks, logger } = opts;
  const path = join(dataDir, `state-${opts.game}.db`);
  // R1: nothing writes the file before its stamp is judged (WAL alone rewrites the header).
  const check = checkGame(path, opts.game);
  if (!check.ok) {
    return check;
  }
  const state = await openState(path, check.value, opts);
  if (!state.ok) {
    return state;
  }
  const { db, cleanStart } = state.value;
  const settings = openSettings(opts, path);
  if (!settings.ok) {
    db.close();
    return settings;
  }
  const readDb = openReadConnection(path, clocks, logger);
  if (!readDb.ok) {
    db.close();
    return readDb;
  }
  const url = opts.readWorkerUrl;
  logger.info({ readWorker: url?.href ?? 'in-thread' }, 'store.read_worker');
  return {
    ok: true,
    value: assembleStore({
      db,
      readDb: readDb.value,
      archiveFs: createNodeArchiveFs(join(dataDir, 'archive', opts.game)),
      game: opts.game,
      ...settings.value,
      clocks,
      logger,
      path,
      quickCheck: cleanStart ? null : (opts.quickCheck ?? runQuickCheck),
      readWorker: url === undefined ? null : { url },
      tailRepair: opts.tailRepair ?? true,
      derivers: opts.derivers ?? DERIVERS,
    }),
  };
};

const openGuarded = async (opts: StoreOpenOptions): Promise<Result<Store, StoreOpenError>> => {
  try {
    return await openUnderLock(opts);
  } catch (error) {
    return openFailed(opts.dataDir, error);
  }
};

/** The holder: daemon.lock first, released last, after every store opened on it closed (S5 R18 step 7, S25 R5). */
const openHolding = async (
  opts: StoreOpenOptions,
): Promise<Result<OpenedStore, StoreOpenError>> => {
  const lock: Result<Lock, StoreOpenError> = await acquireLock({
    dataDir: opts.dataDir,
    clock: lockClock(opts.clocks),
  });
  if (!lock.ok) {
    return lock;
  }
  const opened = await openGuarded(opts);
  if (!opened.ok) {
    lock.value.release();
    return opened;
  }
  const store = opened.value;
  // The closure keeps the lock reachable until its release (a collected handle frees it).
  const shared = shareLock(lock.value);
  let closing: Promise<void> | null = null;
  return {
    ok: true,
    value: {
      ...store,
      heldLock: () => shared.held,
      settingsHandle: () => store.settings,
      close: async () => {
        closing ??= shared.releaseAfterShared(store.close);
        return closing;
      },
    },
  };
};

/** S25 R3, R5: enlisted on the holder's lock first, out again on every Err, and at its own close. */
const openShared = async (
  opts: StoreOpenOptions,
  shared: SharedOpen,
): Promise<Result<OpenedStore, StoreOpenError>> => {
  const enlisted: Enlisted | null = shared.lock.enlist();
  if (enlisted === null) {
    return {
      ok: false,
      error: { code: 'store.locked', detail: `${opts.dataDir}: the lock holder is closing` },
    };
  }
  const opened = await openGuarded(opts);
  if (!opened.ok) {
    enlisted.leave();
    return opened;
  }
  const store = opened.value;
  if (enlisted.holderClosing()) {
    // W1: the holder's close began during this open (a stop mid-start): no caller will close this store, so it closes here.
    const closeFailed = await store.close().then(
      () => '',
      (error: unknown) => `; its close failed: ${messageOf(error)}`,
    );
    enlisted.leave();
    return {
      ok: false,
      error: {
        code: 'store.locked',
        detail: `${opts.dataDir}: the lock holder began closing during this open${closeFailed}`,
      },
    };
  }
  let closing: Promise<void> | null = null;
  return {
    ok: true,
    value: {
      ...store,
      heldLock: () => shared.lock,
      settingsHandle: () => shared.settings,
      close: async () => {
        closing ??= store.close().finally(enlisted.leave);
        return closing;
      },
    },
  };
};

export const openStore = async (
  opts: StoreOpenOptions,
): Promise<Result<OpenedStore, StoreOpenError>> =>
  opts.shared === undefined ? openHolding(opts) : openShared(opts, opts.shared);
