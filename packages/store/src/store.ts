// The Store object (S5 outputs, S8 R10, S10 R5): archive, pricing, ninja, jobs, trade, meta, settings, health() and close() built from open handles. openStore and createTestStore both assemble it here.
// eslint-disable-next-line no-restricted-imports -- health().bytes needs the state file and WAL sizes, read on the refresh timer only (S5 R21)
import { stat } from 'node:fs/promises';
import type Database from 'better-sqlite3';
import type { Game, StoreHealth } from '@exile-workbench/contracts';
import { createAppender, type Appender, type AppendResult } from './archive/appender.ts';
import { createAgentCharactersStore } from './agent/characters.ts';
import { createAgentSearchesStore } from './agent/searches.ts';
import type { AgentStore } from './agent/types.ts';
import { createArchive, type Archive } from './archive/facade.ts';
import { createBuildsStore } from './builds/builds.ts';
import type { BuildsStore } from './builds/types.ts';
import { ownGameOnly } from './archive/game-guard.ts';
import type { ArchiveFs } from './archive/port.ts';
import { createReader } from './archive/reader.ts';
import { createClose } from './close.ts';
import { createExportPgStore, type ExportPgStore } from './export-pg/export-pg.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import { createHealth, type Health } from './health.ts';
import { createJobsStore, type JobsStore } from './jobs/jobs.ts';
import { createLiquidityStore, type LiquidityStore } from './liquidity/liquidity-store.ts';
import { createMarketWatchStore, type MarketWatchStore } from './market-watch/market-watch.ts';
import { createMeta, type Meta } from './meta/meta.ts';
import { createNinjaStore, type NinjaStore } from './ninja/passes.ts';
import { createPricing, type Pricing } from './pricing/pricing.ts';
import { createShopWatchStore } from './shop-watch/shop-watch.ts';
import type { ShopWatchStore } from './shop-watch/types.ts';
import { createSalesWatchStore } from './sales-watch/sales-watch.ts';
import type { SalesWatchStore } from './sales-watch/types.ts';
import { createScannerStore } from './scanner/scanner.ts';
import type { ScannerStore } from './scanner/types.ts';
import { createStashStore } from './stash/stash.ts';
import type { StashStore } from './stash/types.ts';
import { startQuickCheck, type QuickCheckRun } from './quick-check.ts';
import type { ReadConnection } from './read-conn.ts';
import type { Settings } from './settings/settings.ts';
import type { Reads } from './read-worker/types.ts';
import type { Deriver, DerivedRow } from './rebuild/deriver.ts';
import { markCleanShutdown } from './store-game.ts';
import { armGuard, createM2, type StoreRebuild } from './store-m2.ts';
import { ingestOp, type IngestOp } from './trade/ingest.ts';
import { createTradeStore, type TradeStore } from './trade/listings.ts';
import { createWriter, type Writer } from './writer/writer.ts';

export type Store = {
  readonly archive: Archive;
  readonly pricing: Pricing;
  readonly ninja: NinjaStore;
  /** S10 R5: job_runs and job_state. */
  readonly jobs: JobsStore;
  /** S13: mod_liquidity, liquidity_samples and liquidity_runs. */
  readonly liquidity: LiquidityStore;
  readonly trade: TradeStore;
  /** S12a: my_listings, my_listing_asks and shop_polls, for the shop-watch module only. */
  readonly shopWatch: ShopWatchStore;
  /** S12b: market_watch_deferrals, market_watch_runs and market_vanishes, for the market-watch module only. */
  readonly marketWatch: MarketWatchStore;
  /** S12c: merchant_sales and sold_stamps, for the sales-watch module only. */
  readonly salesWatch: SalesWatchStore;
  /** S29: scan_runs and scan_vanishes, for the scanner module only. */
  readonly scanner: ScannerStore;
  /** S29: stash_tabs, stash_snapshots and stash_snapshot_items, for the stash module only. */
  readonly stash: StashStore;
  /** S34, S35: agent_searches and agent_characters, for the agent module only. */
  readonly agent: AgentStore;
  /** S35: build_runs, build_characters and build_sightings, for the builds module only. */
  readonly builds: BuildsStore;
  readonly meta: Meta;
  readonly settings: Settings;
  /** S9 R17: the registered heavy reads, on worker threads or in this thread (R23). */
  readonly reads: Reads;
  readonly rebuild: StoreRebuild;
  /** S11: the export-pg tool's appends, import ops and verification reads. */
  readonly exportPg: ExportPgStore;
  /** From memory only (R21). */
  readonly health: () => StoreHealth;
  /** R18. A second call waits for the first and does nothing more. */
  readonly close: () => Promise<void>;
};

export type AssembleOptions = {
  /** The writer's connection, the only read-write one. */
  readonly db: Database.Database;
  readonly readDb: ReadConnection;
  readonly archiveFs: ArchiveFs;
  readonly settings: Settings;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  /** The state file's path (StoreHealth.path). */
  readonly path: string;
  /** R19: the check to run after ready on an unclean start, null on a clean one (cleanStart true, quickCheck skipped). */
  readonly quickCheck: QuickCheckRun | null;
  /** S9 R30: putDurable under synchronous FULL, read once at open. */
  readonly durableFull: boolean;
  /** S9 R18: the worker entry, null runs heavy reads in this thread (R23). */
  readonly readWorker: { readonly url: URL } | null;
  /** S9 R29: false never starts the tail repair (a store opened for --rebuild repair). */
  readonly tailRepair: boolean;
  readonly derivers: readonly Deriver<DerivedRow>[];
  /** A test seam (S9 R2): the op a trade record's line becomes. Absent: the live listing ingest. */
  readonly ingest?: IngestOp;
  /** S25 R12: the state file's game, the only one its archive takes. Absent = poe2 (the M1 and M2 callers). */
  readonly game?: Game;
};

const CLOSED_DETAIL = 'the store is closed';

const sizeOf = async (file: string): Promise<number> => {
  try {
    return (await stat(file)).size;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return 0;
    }
    throw error;
  }
};

/** R21: the state file plus its WAL, 0 for a memory database. */
const statBytesOf =
  (db: Database.Database, path: string): (() => Promise<number>) =>
  async () =>
    db.memory ? 0 : (await sizeOf(path)) + (await sizeOf(`${path}-wal`));

type Gate = {
  readonly open: () => boolean;
  readonly refuse: () => void;
  /** Runs `append` unless refused, tracking it until it settles. */
  readonly track: <T>(append: () => Promise<T>) => Promise<T>;
  readonly settled: () => Promise<void>;
};

/** R18 step 1: new ops refused, appends already accepted tracked until they settle. */
const createGate = (): Gate => {
  let open = true;
  const running = new Set<Promise<unknown>>();
  return {
    open: () => open,
    refuse: () => {
      open = false;
    },
    track: async (append) => {
      const run = append();
      running.add(run);
      try {
        return await run;
      } finally {
        running.delete(run);
      }
    },
    settled: async () => {
      await Promise.allSettled([...running]);
    },
  };
};

const closedArchive = (archive: Archive, gate: Gate): Archive => {
  const closed: AppendResult = {
    ok: false,
    error: { kind: 'archive', cause: 'closed', detail: CLOSED_DETAIL },
  };
  return {
    append: async (record, signal) =>
      gate.open() ? gate.track(async () => archive.append(record, signal)) : closed,
    appendAnswer: async (stream, answer, signal) =>
      gate.open() ? gate.track(async () => archive.appendAnswer(stream, answer, signal)) : closed,
    appendLine: async (stream, line, signal) =>
      gate.open() ? gate.track(async () => archive.appendLine(stream, line, signal)) : closed,
    read: archive.read,
    writable: async (signal) => gate.open() && archive.writable(signal),
  };
};

const closedWriter = (writer: Writer, gate: Gate): Writer => {
  const refused = { ok: false, error: { code: 'store.write', detail: CLOSED_DETAIL } } as const;
  return {
    ...writer,
    submit: async (op) => (gate.open() ? writer.submit(op) : refused),
    submitDurable: async (op) => (gate.open() ? writer.submitDurable(op) : refused),
  };
};

/** R25: each read the Store hands out runs timed on the read connection, under `<module>.<query>`. */
const createReads = (
  opts: AssembleOptions,
  writers: { readonly gated: Writer; readonly closeWriter: Writer },
): {
  readonly meta: Meta;
  readonly pricing: Pricing;
  readonly ninja: NinjaStore;
  readonly jobs: JobsStore;
  readonly trade: TradeStore;
  readonly shopWatch: ShopWatchStore;
  readonly marketWatch: MarketWatchStore;
  readonly salesWatch: SalesWatchStore;
} => {
  const { db, readDb, clocks, logger } = opts;
  const writer = writers.gated;
  // ninja and jobs time their own reads through the read connection's timed.
  const ninja = createNinjaStore({ writer, readDb: readDb.db, timed: readDb.timed });
  const jobs = createJobsStore({ writer, readDb: readDb.db, clocks, logger, timed: readDb.timed });
  const reads = timedReads(readDb, {
    meta: createMeta({
      db,
      reader: readDb.db,
      writer,
      // R18: a value handed to put before close keeps its follow-up ops past the gate.
      closeWriter: writers.closeWriter,
      clocks,
      logger,
    }),
    pricing: createPricing({ writer, readDb: readDb.db, clocks, timed: readDb.timed }),
    trade: createTradeStore({ readDb: readDb.db }),
  });
  // shop-watch times its own reads through the read connection's timed, as ninja and jobs do.
  const shopWatch = createShopWatchStore({
    writer,
    readDb: readDb.db,
    clocks,
    timed: readDb.timed,
  });
  const marketWatch = createMarketWatchStore({
    writer,
    readDb: readDb.db,
    clocks,
    logger,
    timed: readDb.timed,
  });
  const salesWatch = createSalesWatchStore({
    writer,
    readDb: readDb.db,
    clocks,
    logger,
    timed: readDb.timed,
  });
  return { ...reads, ninja, jobs, shopWatch, marketWatch, salesWatch };
};

/** S29's scanner and stash members, each timing its own reads. */
const createS29 = (
  writer: Writer,
  readDb: ReadConnection,
): { readonly scanner: ScannerStore; readonly stash: StashStore } => {
  const deps = { writer, readDb: readDb.db, timed: readDb.timed };
  return { scanner: createScannerStore(deps), stash: createStashStore(deps) };
};

/** M3d's agent and builds members, the agent ones timing their own reads. */
const createM3d = (
  writer: Writer,
  readDb: ReadConnection,
  { archiveFs, clocks }: Pick<AssembleOptions, 'archiveFs' | 'clocks'>,
): { readonly agent: AgentStore; readonly builds: BuildsStore } => {
  const deps = { writer, readDb: readDb.db, timed: readDb.timed };
  return {
    agent: {
      searches: createAgentSearchesStore(deps),
      characters: createAgentCharactersStore(deps),
    },
    builds: createBuildsStore({ ...deps, archiveFs, yieldMacrotask: clocks.yieldMacrotask }),
  };
};

const timedReads = (
  readDb: ReadConnection,
  reads: { readonly meta: Meta; readonly pricing: Pricing; readonly trade: TradeStore },
): { readonly meta: Meta; readonly pricing: Pricing; readonly trade: TradeStore } => ({
  meta: { ...reads.meta, get: (key) => readDb.timed('meta.get', () => reads.meta.get(key)) },
  pricing: {
    ...reads.pricing,
    cachedAnswer: (q) => readDb.timed('pricing.cachedAnswer', () => reads.pricing.cachedAnswer(q)),
  },
  trade: {
    listingsOf: (league, queryIds) =>
      readDb.timed('trade.listingsOf', () => reads.trade.listingsOf(league, queryIds)),
  },
});

/** Builds the Store over open handles. The caller keeps what it opened outside them (the lock). */
/** The appender reports to the writer, the writer writes rejected lines through the appender. */
const createCore = (
  opts: AssembleOptions,
): { readonly appender: Appender; readonly writer: Writer } => {
  const { db, archiveFs, clocks, logger } = opts;
  const late: { writer: Writer | null } = { writer: null };
  const appender = createAppender({
    fs: archiveFs,
    clocks,
    logger,
    onResult: (succeeded, detail) => {
      late.writer?.noteAppend(succeeded, detail);
    },
  });
  const writer = createWriter({
    db,
    appender,
    clocks,
    logger,
    durableFull: () => opts.durableFull,
  });
  late.writer = writer;
  return { appender, writer };
};

const startHealth = (
  opts: AssembleOptions,
  parts: {
    readonly writer: Writer;
    readonly appender: Appender;
    readonly reader: ReturnType<typeof createReader>;
    readonly meta: Meta;
  },
): Health => {
  const { db, readDb, archiveFs, clocks, logger, path } = opts;
  const health = createHealth({
    writer: parts.writer,
    appender: parts.appender,
    reader: parts.reader,
    readConn: readDb,
    fs: archiveFs,
    meta: parts.meta.counters,
    statBytes: statBytesOf(db, path),
    path,
    cleanStart: opts.quickCheck === null,
    clocks,
    logger,
  });
  health.setQuickCheck(opts.quickCheck === null ? 'skipped' : 'pending');
  // The first size read: bytes and reachable are known before the 30000 ms refresh.
  health.refreshBytes().catch(() => undefined);
  return health;
};

/** S11: the export-pg member, its appends through the close gate as the archive's. */
const createExportPg = (
  opts: AssembleOptions,
  gate: Gate,
  parts: {
    readonly appender: Appender;
    readonly gated: Writer;
    readonly reader: ReturnType<typeof createReader>;
  },
): ExportPgStore =>
  createExportPgStore({
    append: async (stream, line, signal) =>
      gate.open()
        ? gate.track(async () => parts.appender.append(stream, line, signal))
        : { ok: false, error: { kind: 'archive', cause: 'closed', detail: CLOSED_DETAIL } },
    submitDurable: async (op) => parts.gated.submitDurable(op),
    read: parts.reader.read,
    readDb: opts.readDb.db,
    fs: opts.archiveFs,
    clocks: opts.clocks,
    yieldMacrotask: opts.clocks.yieldMacrotask,
  });

/** S13's liquidity and S11's exportPg members. */
const createToolParts = (
  opts: AssembleOptions,
  gate: Gate,
  parts: {
    readonly appender: Appender;
    readonly gated: Writer;
    readonly reader: ReturnType<typeof createReader>;
  },
): { readonly liquidity: LiquidityStore; readonly exportPg: ExportPgStore } => ({
  liquidity: createLiquidity(opts, parts.gated),
  exportPg: createExportPg(opts, gate, parts),
});

const createLiquidity = (opts: AssembleOptions, gated: Writer): LiquidityStore =>
  createLiquidityStore({
    writer: gated,
    readDb: opts.readDb,
    archiveFs: opts.archiveFs,
    clocks: opts.clocks,
    yieldMacrotask: opts.clocks.yieldMacrotask,
  });

export const assembleStore = (raw: AssembleOptions): Store => {
  // S9 R2: every part writes through the guarded handle, close keeps the raw one (its schema_version read).
  const opts = { ...raw, db: armGuard(raw.db) };
  const { db, readDb, archiveFs, clocks, logger, path } = opts;
  const gate = createGate();
  const { appender, writer } = createCore(opts);
  // Callers write through the gated writer, close and the health check through the real one.
  const gated = closedWriter(writer, gate);
  const reader = createReader({ fs: archiveFs, logger });
  const m2 = createM2(opts, { writer: gated, stopped: () => !gate.open() });
  const parts = createReads(opts, {
    gated,
    closeWriter: writer,
  });
  const { meta } = parts;
  const health = startHealth(opts, { writer, appender, reader, meta });
  const archive = createArchive({
    appender,
    reader,
    writer: gated,
    ingest: opts.ingest ?? ingestOp,
    clocks,
    writable: health.writableCheck,
  });
  const run = m2.quickCheck(opts.quickCheck);
  const quickCheck =
    run === null ? null : startQuickCheck({ run, path, health, writer, appender, clocks, logger });
  const close = createClose({
    refuse: () => {
      gate.refuse();
      meta.beginClose();
    },
    stopReads: m2.stopReads,
    stopTail: m2.stopTail,
    appendsSettled: gate.settled,
    writer,
    meta,
    // The flag goes through the meta module (R27) over the ungated writer.
    markClean: async () =>
      markCleanShutdown(createMeta({ db, reader: readDb.db, writer, clocks, logger })),
    health,
    quickCheck,
    appender,
    db: raw.db,
    readConn: readDb,
    clocks,
    logger,
  });
  return {
    archive: closedArchive(ownGameOnly(archive, opts.game ?? 'poe2'), gate),
    ...parts,
    ...createS29(gated, readDb),
    ...createM3d(gated, readDb, opts),
    ...createToolParts(opts, gate, { appender, gated, reader }),
    settings: opts.settings,
    reads: m2.reads,
    rebuild: m2.rebuild,
    health: health.health,
    close,
  };
};
