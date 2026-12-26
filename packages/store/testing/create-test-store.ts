// The test store (S5 R26, ADR-0008): the real Store over a clone of the worker's migrated buffer, a memory archive, memory settings and fake clocks.
import type { z } from 'zod';
import type { MigrationFolder } from '../src/migrations.ts';
import { openStore, type OpenedStore, type StoreOpenOptions } from '../src/open.ts';
import { wrapReadConnection } from '../src/read-conn.ts';
import { DERIVERS } from '../src/rebuild/derivers.ts';
import type { SettingsFs } from '../src/settings/atomic-write.ts';
import { loadSettings, type Settings } from '../src/settings/settings.ts';
import { assembleStore, type Store } from '../src/store.ts';
import type { StoreLogger } from '../src/deps.ts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from './fake-clocks.ts';
import { MemoryArchive } from './memory-archive.ts';
import { exportPgFolders as exportFolders } from './export-pg-schema.ts';
import { fullSchemaDb, fullSchemaFolders as fullFolders } from './full-schema.ts';
import { migratedMemoryDb } from './migrated-db.ts';
import { fetchRecord as fetchLine } from './fetch-lines.ts';
import { writeBuilds } from './write-builds.ts';
import { filesUnder as listFiles } from './files-under.ts';
import {
  BuildsArchiveSchema,
  rowsOfArchive,
  type BuildsArchive,
  type BuildsRows,
} from '../src/builds/fixture-archive.testing.ts';
import {
  dumpStateFile as dumpFile,
  seedStateFile as seedFile,
  type StateDump,
} from './state-file-rows.ts';

// S11 Task 10: a tool test migrates its state file as the daemon would, sales-watch from the daemon's folder (D-S11-X1).
/** Every module's migration folders, as the daemon hands them (S9 R32). */
export const fullSchemaFolders = (): readonly MigrationFolder[] => fullFolders();
/** The bytes of an empty state file holding every module's migrations, a copy of the worker's one migrated buffer (R26). */
export const migratedStateFile = (): Buffer => {
  const db = fullSchemaDb();
  try {
    return db.serialize();
  } finally {
    db.close();
  }
};
/** fullSchemaFolders, S12c's sales-watch included (D-S11-X1). */
export const exportPgFolders = (): readonly MigrationFolder[] => exportFolders();
/** S22: every file under dir as `<stream>/<file>`, none when the folder does not exist. */
export const filesUnder = (dir: string): readonly string[] => listFiles(dir);
/** S26: one fetch line of the recorded answer, for the daemon's rebuild tests. */
export const fetchRecord: typeof fetchLine = (line) => fetchLine(line);
/** S35: the builds fixture's `archive` as the three build tables' rows, for the build doors' tests. */
export const buildsRowsOf: typeof rowsOfArchive = (league, archive, ids) =>
  rowsOfArchive(league, archive, ids);
/** The fixture's `archive` member, parsed. */
export const buildsArchiveOf = (value: unknown): BuildsArchive => BuildsArchiveSchema.parse(value);
export type BuildsTestRows = BuildsRows;
/** The three build tables' rows into a test store. */
export const seedBuilds = async (t: TestStore, rows: BuildsRows): Promise<void> =>
  writeBuilds(t, rows);
/** Rows into every table of a state file the daemon's open migrated; returns the seeded tables. */
export const seedStateFile = (path: string, rowsPerTable: number): readonly string[] =>
  seedFile(path, rowsPerTable);
/** schema, user_version, page_size and every table's rows of the state file at `path`. */
export const dumpStateFile = (path: string): StateDump => dumpFile(path);

/** The default wall instant, 26.10.2026 12:00 UTC: a fixed time, never the machine's. */
const DEFAULT_NOW_MS = 1_793_016_000_000;
const DATA_DIR = 'mem-data';
const MEMORY_PATH = ':memory:';

export type TestStoreOptions = {
  readonly folders: readonly MigrationFolder[];
  /** Wall time at the start, in ms since the epoch. */
  readonly now?: number;
  /** Monotonic time at the start, in ms. */
  readonly mono?: number;
  /** Each section's schema (R22), as the daemon hands openStore. None by default: every update refuses. */
  readonly settingsSchemas?: Readonly<Record<string, z.ZodType>>;
  /** S9 R30: putDurable under synchronous FULL. Default false. */
  readonly durableFull?: boolean;
};

export type TestStore = {
  readonly store: Store;
  readonly archive: MemoryArchive;
  readonly wall: FakeWallClock;
  readonly mono: FakeMonoClock;
};

const silent: StoreLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const;

/** settings.json in memory: absent at the start, renames land at once. */
const memorySettingsFs = (): SettingsFs => {
  const files = new Map<string, string>();
  return {
    readText: (path) => files.get(path) ?? null,
    writeTmp: (path, text) => {
      files.set(path, text);
    },
    fsync: () => undefined,
    rename: (from, to) => {
      const text = files.get(from);
      if (text === undefined) {
        throw new Error(`ENOENT ${from}`);
      }
      files.set(to, text);
      files.delete(from);
    },
  };
};

const memorySettings = (
  clocks: ReturnType<typeof fakeStoreClocks>,
  schemas: Readonly<Record<string, z.ZodType>>,
): Settings => {
  const loaded = loadSettings({
    dataDir: DATA_DIR,
    schemas,
    fs: memorySettingsFs(),
    clocks,
    logger: silent,
  });
  if (!loaded.ok) {
    throw new Error(`createTestStore: ${loaded.error.code}: ${loaded.error.detail}`);
  }
  return loaded.value;
};

export type TestStorePairOptions = {
  readonly folders: readonly MigrationFolder[];
  readonly settingsSchemas?: Readonly<Record<string, z.ZodType>>;
};

export type TestStorePair = {
  readonly poe2: OpenedStore;
  readonly poe1: OpenedStore;
  readonly wall: FakeWallClock;
  readonly mono: FakeMonoClock;
  /** PoE1 first, then PoE2 and its lock (S25 R9). */
  readonly close: () => Promise<void>;
};

const openOrThrow = async (opts: StoreOpenOptions): Promise<OpenedStore> => {
  const opened = await openStore(opts);
  if (!opened.ok) {
    throw new Error(`openTestStorePair ${opts.game}: ${opened.error.code}: ${opened.error.detail}`);
  }
  return opened.value;
};

/**
 * S25: the real openStore twice on `dataDir`, a temp folder the caller owns and removes: `poe2` holding
 * daemon.lock and settings.json, then `poe1` sharing them. Fake clocks, the timers never fire unless advanced.
 */
export const openTestStorePair = async (
  dataDir: string,
  opts: TestStorePairOptions,
): Promise<TestStorePair> => {
  const wall = new FakeWallClock(DEFAULT_NOW_MS);
  const mono = new FakeMonoClock();
  const base = {
    dataDir,
    migrations: opts.folders,
    clocks: fakeStoreClocks(wall, mono),
    logger: silent,
    settingsSchemas: opts.settingsSchemas ?? {},
  };
  const poe2 = await openOrThrow({ ...base, game: 'poe2' });
  const poe1 = await openStore({
    ...base,
    game: 'poe1',
    shared: { lock: poe2.heldLock(), settings: poe2.settingsHandle() },
  });
  if (!poe1.ok) {
    await poe2.close();
    throw new Error(`openTestStorePair poe1: ${poe1.error.code}: ${poe1.error.detail}`);
  }
  const close = async (): Promise<void> => {
    await poe1.value.close();
    await poe2.close();
  };
  return { poe2, poe1: poe1.value, wall, mono, close };
};

/** A fresh store per call (R26). No file system, no port, no WAL, no lock. */
export const createTestStore = (opts: TestStoreOptions): TestStore => {
  const wall = new FakeWallClock(opts.now ?? DEFAULT_NOW_MS);
  const mono = new FakeMonoClock();
  mono.advance(opts.mono ?? 0);
  const clocks = fakeStoreClocks(wall, mono);
  const archive = new MemoryArchive(mono);
  const db = migratedMemoryDb(opts.folders);
  const store = assembleStore({
    db,
    // A memory database has no second connection: the read side wraps the writer's handle.
    readDb: wrapReadConnection(db, clocks, silent),
    archiveFs: archive,
    settings: memorySettings(clocks, opts.settingsSchemas ?? {}),
    clocks,
    logger: silent,
    path: MEMORY_PATH,
    quickCheck: null,
    durableFull: opts.durableFull ?? false,
    // S9 R23: heavy reads run in this thread on the memory database, no worker.
    readWorker: null,
    tailRepair: false,
    derivers: DERIVERS,
  });
  return { store, archive, wall, mono };
};
