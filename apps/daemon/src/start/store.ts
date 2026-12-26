// The store start step (S7 R2, S5 R22, R24): openStore over the registry's migration folders, the daemon clock and a held logger, its failures as start failures, and the settings sections the daemon reads.
import { join } from 'node:path';
import { z } from 'zod';
import { DEFAULT_DAEMON_PORT, type Game, type Result } from '@exile-workbench/contracts';
import { PluginsSettingsSchema } from '@exile-workbench/contracts/plugins';
import {
  openStore,
  parseLoose,
  type DerivedRow,
  type Deriver,
  type LooseSection,
  type OpenedStore,
  type SettingsDoc,
  type StoreClocks,
  type StoreLogger,
  type StoreOpenError,
  type StoreOpenOptions,
} from '@exile-workbench/store';
import { nextMacrotask, type Clock } from '../adapters/clock.ts';
import type { BaseContext, DaemonModule } from '../define-module.ts';
import { migrationFolders } from '../migration-folders.ts';
import type { Closer } from './close-stack.ts';
import { startError, type StartFailure, type StartStep } from './flags.ts';
import { keepWatchDefaults } from './watch-defaults.ts';

const SETTINGS_FILE = 'settings.json';

const STORE_FAILURE = {
  'store.locked': 'store-locked',
  'store.data_dir': 'data-dir',
  'store.open': 'store-open',
  'store.wrong_game': 'store-open',
  'store.migration_edited': 'store-open',
  'store.corrupt': 'store-open',
  'store.settings': 'settings',
} as const satisfies Readonly<Record<StoreOpenError['code'], StartFailure>>;

// S7's section of S5's settings file. The store owns the file (S5 R22), the other sections pass untouched.
const DaemonSettingsSchema = z.strictObject({
  // The default is only told, to the Configure page (S16 R17): readers of the section take an absent port as one nobody chose.
  port: z.int().min(1024).max(65535).meta({ default: DEFAULT_DAEMON_PORT }).exactOptional(),
  keepRunning: z.boolean().exactOptional(),
});

type StoreLogLine = {
  readonly level: keyof StoreLogger;
  readonly obj: object;
  readonly msg: string;
};

// Lines the store logs while it opens, before the token step makes the daemon log.
const STORE_LINES_HELD = 100;

export type StoreLog = {
  readonly logger: StoreLogger;
  /** Hands every held line to `target` in order, then logs straight to it. */
  readonly attach: (target: StoreLogger) => void;
};

/** The store's logger: held while the daemon log does not exist yet, then the daemon log's child. */
export const createStoreLog = (): StoreLog => {
  const held: StoreLogLine[] = [];
  const state: { target: StoreLogger | null; dropped: number } = { target: null, dropped: 0 };
  const line =
    (level: keyof StoreLogger) =>
    (obj: object, msg: string): void => {
      if (state.target !== null) {
        state.target[level](obj, msg);
      } else if (held.length < STORE_LINES_HELD) {
        held.push({ level, obj, msg });
      } else {
        state.dropped += 1;
      }
    };
  const attach = (target: StoreLogger): void => {
    state.target = target;
    for (const { level, obj, msg } of held.splice(0)) {
      target[level](obj, msg);
    }
    if (state.dropped > 0) {
      target.warn({ dropped: state.dropped }, 'store lines dropped before the daemon log opened');
    }
  };
  return { logger: { info: line('info'), warn: line('warn'), error: line('error') }, attach };
};

/** S5 R24: the store's timers over the daemon clock, a cancelled timer never fires; the hop is the adapter's real setImmediate. */
export const storeClocks = (clock: Clock): StoreClocks => ({
  nowMs: clock.nowMs,
  monoMs: clock.monoMs,
  yieldMacrotask: nextMacrotask,
  setTimeout: (fn, ms) => {
    const timer = { live: true };
    clock
      .sleep(ms)
      .then(() => {
        if (timer.live) {
          fn();
        }
      })
      .catch(() => undefined);
    return () => {
      timer.live = false;
    };
  },
});

/** S5 R22: the schema of each section the daemon owns, the daemon's own and each module's. */
export const settingsSchemasOf = (
  modules: readonly DaemonModule[],
): ReadonlyMap<string, z.ZodType> =>
  new Map<string, z.ZodType>([
    ['daemon', DaemonSettingsSchema],
    ...modules.map((m): [string, z.ZodType] => [m.name, m.settings]),
    // S48 D-S48-7: the enabled set, written through the settings module; after the modules, so their order holds.
    ['plugins', PluginsSettingsSchema],
  ]);

export type StoreStartOptions = {
  readonly dataDir: string;
  /** The state file `openDaemonStore` opens: `poe1` for `--rebuild repair --game poe1` alone (S26 R8). Absent = `poe2`. */
  readonly game?: Game;
  readonly clock: Clock;
  readonly modules: readonly DaemonModule[];
  readonly log: StoreLog;
  /** S9 R29: false for `--rebuild repair`, handed to openStore as given. */
  readonly tailRepair?: boolean;
  /** S9 R24: handed to openStore as given (AC51's test deriver). */
  readonly derivers?: readonly Deriver<DerivedRow>[];
  /** S9 R18: the read worker entry, handed to openStore as given. */
  readonly readWorkerUrl?: URL;
};

/** Both state files are opened, so no game is picked. */
type StorePairOptions = Omit<StoreStartOptions, 'game'>;

/** Decorator over the store log (fix-round W3): every line of one store's open and life carries its `game`. */
const gameLogger = (logger: StoreLogger, game: Game): StoreLogger => ({
  info: (obj, msg) => {
    logger.info({ game, ...obj }, msg);
  },
  warn: (obj, msg) => {
    logger.warn({ game, ...obj }, msg);
  },
  error: (obj, msg) => {
    logger.error({ game, ...obj }, msg);
  },
});

/** The open options of one state file: the registry's one migration list for every game (S25 data). */
const openOptionsOf = (opts: StoreStartOptions, game: Game): StoreOpenOptions => {
  const { dataDir, clock, modules, log, ...passed } = opts;
  return {
    ...passed,
    dataDir,
    game,
    migrations: migrationFolders(),
    clocks: storeClocks(clock),
    logger: gameLogger(log.logger, game),
    settingsSchemas: Object.fromEntries(settingsSchemasOf(modules)),
  };
};

/** S7 R2's store step: daemon.lock first, settings.json read inside the open (S5 R22). */
export const openDaemonStore = async (opts: StoreStartOptions): Promise<StartStep<OpenedStore>> => {
  const { modules, log } = opts;
  const store = await openStore(openOptionsOf(opts, opts.game ?? 'poe2'));
  if (!store.ok) {
    return startError(STORE_FAILURE[store.error.code], store.error.detail);
  }
  // TS-MOD-19: a newer key is a warning, logged once here, never a refusal.
  for (const key of unknownSettingsKeys(store.value.settings.read(), modules)) {
    log.logger.warn({ key }, 'settings key unknown to this build, kept in the file');
  }
  return store;
};

/**
 * S25 R6: state-poe1.db on the PoE2 store's lock and settings, after it. A failure is one warn line and the
 * caller's degrade (`storeFor('poe1')` answers store.unavailable), never a failed start.
 */
export const openPoe1Store = async (
  first: OpenedStore,
  opts: StorePairOptions,
): Promise<Result<OpenedStore, StoreOpenError>> => {
  const store = await openStore({
    ...openOptionsOf(opts, 'poe1'),
    shared: { lock: first.heldLock(), settings: first.settingsHandle() },
  });
  if (!store.ok) {
    opts.log.logger.warn(
      { code: store.error.code, detail: store.error.detail },
      'store.poe1-open-failed',
    );
  }
  return store;
};

/**
 * S7 R8 (amended 10.12.2026): how long the stop waits for one store's close. A hang guard, not a measured
 * figure: the `store closed` line's durations are what it is re-set from.
 */
const STORE_CLOSE_BOUND_MS = 30_000;

/** S7 R8, AC29: one store's closer under the store bound, its duration logged once it settles. */
export const storeCloserOf = (
  { what, clock, logger }: { what: string; clock: Pick<Clock, 'monoMs'>; logger: StoreLogger },
  close: () => Promise<void>,
): Closer => ({
  what,
  boundMs: STORE_CLOSE_BOUND_MS,
  outsideBudget: true,
  close: async () => {
    const started = clock.monoMs();
    const took = (outcome: 'closed' | 'threw'): void => {
      logger.info({ durationMs: Math.round(clock.monoMs() - started), outcome }, 'store closed');
    };
    try {
      await close();
    } catch (error) {
      took('threw');
      throw error;
    }
    took('closed');
  },
});

/**
 * S25 R6, R9: PoE2's state file, then PoE1's on its lock, each close handed to `onOpen` as it opens, so a
 * reverse-order close stack closes PoE1 first. PoE2's failure fails the start; PoE1's is null and one warn line.
 */
export const openStateStores = async (
  opts: StorePairOptions,
  onOpen: (closer: Closer) => void,
): Promise<StartStep<{ readonly poe2: OpenedStore; readonly poe1: OpenedStore | null }>> => {
  const poe2 = await openDaemonStore(opts);
  if (!poe2.ok) {
    return poe2;
  }
  const { clock } = opts;
  const logger = (game: Game): StoreLogger => gameLogger(opts.log.logger, game);
  onOpen(storeCloserOf({ what: 'store', clock, logger: logger('poe2') }, poe2.value.close));
  await keepWatchDefaults({ ...poe2.value, logger: logger('poe2') });
  const poe1 = await openPoe1Store(poe2.value, opts);
  if (poe1.ok) {
    onOpen(storeCloserOf({ what: 'store poe1', clock, logger: logger('poe1') }, poe1.value.close));
  }
  return { ok: true, value: { poe2: poe2.value, poe1: poe1.ok ? poe1.value : null } };
};

type ModuleStore = BaseContext['store'];

/** S25 R7: `ctx.storeFor`: poe2 = the PoE2 store part always, poe1 when its open succeeded, else store.unavailable. */
export const storeForOf = (
  poe2: ModuleStore,
  poe1: ModuleStore | null,
): NonNullable<BaseContext['storeFor']> => {
  const parts: Readonly<Record<Game, ModuleStore | null>> = { poe2, poe1 };
  return (game) => {
    const part = parts[game];
    return part === null
      ? { ok: false, error: { code: 'store.unavailable', game } }
      : { ok: true, value: part };
  };
};

export type Settings = {
  readonly port: number | undefined;
  readonly modules: ReadonlyMap<string, unknown>;
};

/**
 * S5 R22, TS-MOD-19: a section parses loose. A known field that fails still refuses (R23), a key the
 * schema does not know is named and left out of what the module gets, so a rollback build starts.
 */
const readSection = (
  name: string,
  schema: z.ZodType,
  raw: unknown,
): Result<LooseSection, string> => {
  const parsed = parseLoose(name, schema, raw ?? {});
  return parsed.ok
    ? parsed
    : { ok: false, error: `${parsed.error.zodPath}: ${parsed.error.message}` };
};

type Sections = {
  readonly port: number | undefined;
  readonly modules: ReadonlyMap<string, unknown>;
  readonly unknown: readonly string[];
};

const readSections = (
  doc: SettingsDoc,
  modules: readonly DaemonModule[],
): Result<Sections, string> => {
  const daemon = readSection('daemon', DaemonSettingsSchema, doc['daemon']);
  if (!daemon.ok) {
    return daemon;
  }
  const unknown = [...daemon.value.unknown];
  const sections = new Map<string, unknown>();
  for (const module of modules) {
    const section = readSection(module.name, module.settings, doc[module.name]);
    if (!section.ok) {
      return section;
    }
    unknown.push(...section.value.unknown);
    // The module's own start parses it: a second parse of the schema's output would refuse a transform.
    sections.set(module.name, section.value.input);
  }
  const { port } = DaemonSettingsSchema.parse(daemon.value.value);
  return { ok: true, value: { port, modules: sections, unknown } };
};

/** The keys of the daemon's sections their schemas do not know, `<section>.<key>` (TS-MOD-19). */
export const unknownSettingsKeys = (
  doc: SettingsDoc,
  modules: readonly DaemonModule[],
): readonly string[] => {
  const read = readSections(doc, modules);
  return read.ok ? read.value.unknown : [];
};

/** The sections the store read and parsed loose (S5 R22): each module gets its section as the file holds it, unknown keys left out. */
export const readSettings = (
  dataDir: string,
  doc: SettingsDoc,
  modules: readonly DaemonModule[],
): StartStep<Settings> => {
  const read = readSections(doc, modules);
  if (!read.ok) {
    return startError('settings', `${join(dataDir, SETTINGS_FILE)}: ${read.error}`);
  }
  return { ok: true, value: { port: read.value.port, modules: read.value.modules } };
};
