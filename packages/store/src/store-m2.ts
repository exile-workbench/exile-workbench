// The Store's M2 parts (S9 R2, R22, R23, R28, R29): the guarded writer handle, heavy reads, the tail repair after a passing quick_check and the rebuild handle.
import type Database from 'better-sqlite3';
import type { ArchiveFs } from './archive/port.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import { MUTABLE_TABLES } from './mutable-tables.ts';
import type { QuickCheckRun } from './quick-check.ts';
import type { ReadConnection } from './read-conn.ts';
import { createReadPool } from './read-worker/pool.ts';
import { createNodeWorkerPort } from './read-worker/node-worker.ts';
import { runInThread } from './read-worker/in-thread.ts';
import { HEAVY_READS } from './read-worker/registry.ts';
import type { Reads } from './read-worker/types.ts';
import type { Deriver, DerivedRow } from './rebuild/deriver.ts';
import { repairFromArchive, type RebuildDeps, type RepairReport } from './rebuild/repair.ts';
import { runTailRepair } from './rebuild/tail.ts';
import { guardWriterDb } from './writer/guarded-db.ts';
import type { Writer } from './writer/writer.ts';

/** R28 through the store's own writer: `from` is a day `YYYY-MM-DD`, null reads every file. */
export type StoreRebuild = {
  readonly repair: (from: string | null) => Promise<RepairReport>;
};

export type M2Options = {
  readonly readDb: ReadConnection;
  readonly archiveFs: ArchiveFs;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  readonly path: string;
  readonly readWorker: { readonly url: URL } | null;
  readonly tailRepair: boolean;
  readonly derivers: readonly Deriver<DerivedRow>[];
};

export type M2Parts = {
  readonly reads: Reads;
  readonly rebuild: StoreRebuild;
  /** R29: `run` wrapped so a passing check starts the tail repair, null stays null. */
  readonly quickCheck: (run: QuickCheckRun | null) => QuickCheckRun | null;
  /** R22: the pool's stop, a no-op in-thread. */
  readonly stopReads: () => Promise<void>;
  /** R29: every pending repair wait fires at once, so the loop sees `stopped` and queues nothing more. */
  readonly stopTail: () => void;
};

/** S9 R2: the writer connection behind the statement guard. */
export const armGuard = (db: Database.Database): Database.Database =>
  guardWriterDb(db, MUTABLE_TABLES);

type Wakeable = { readonly clocks: StoreClocks; readonly wake: () => void };

/** The clocks with every armed timer fired early by `wake`, and every later one at once: a retry wait never outlives close. */
const wakeableClocks = (clocks: StoreClocks): Wakeable => {
  const armed = new Set<{ readonly fire: () => void; readonly cancel: () => void }>();
  const state = { woken: false };
  return {
    clocks: {
      nowMs: clocks.nowMs,
      monoMs: clocks.monoMs,
      yieldMacrotask: clocks.yieldMacrotask,
      setTimeout: (fn, ms) => {
        if (state.woken) {
          queueMicrotask(fn);
          return () => undefined;
        }
        const timer = {
          fire: () => {
            armed.delete(timer);
            fn();
          },
          cancel: clocks.setTimeout(() => {
            timer.fire();
          }, ms),
        };
        armed.add(timer);
        return () => {
          armed.delete(timer);
          timer.cancel();
        };
      },
    },
    wake: () => {
      state.woken = true;
      for (const timer of [...armed]) {
        timer.cancel();
        timer.fire();
      }
    },
  };
};

const readsOf = (
  opts: M2Options,
): { readonly reads: Reads; readonly stop: () => Promise<void> } => {
  const { readDb, clocks, logger, readWorker } = opts;
  if (readWorker === null) {
    return {
      reads: runInThread({ conn: readDb, registry: HEAVY_READS, clocks }),
      stop: async () => Promise.resolve(),
    };
  }
  const pool = createReadPool({
    port: createNodeWorkerPort({ url: readWorker.url, path: opts.path }),
    clocks,
    logger,
    onLongRead: readDb.note,
  });
  return { reads: { run: pool.run }, stop: pool.stop };
};

const logTail = (logger: StoreLogger, report: RepairReport): void => {
  const inserted = report.files.reduce((sum, file) => sum + file.inserted, 0);
  logger.info(
    { files: report.files.length, inserted, incomplete: report.incomplete?.reason ?? null },
    'rebuild.tail_repair_done',
  );
};

/** The M2 parts over the gated writer: `stopped` is true once close began. */
export const createM2 = (
  opts: M2Options,
  wiring: { readonly writer: Pick<Writer, 'submit'>; readonly stopped: () => boolean },
): M2Parts => {
  const { logger } = opts;
  const wakeable = wakeableClocks(opts.clocks);
  const deps: RebuildDeps = {
    writer: wiring.writer,
    archiveFs: opts.archiveFs,
    readDb: opts.readDb.db,
    clocks: wakeable.clocks,
    logger,
    // S9 R29: the paced repair yields one macrotask per chunk, through the injected clocks.
    yieldMacrotask: opts.clocks.yieldMacrotask,
    stopped: wiring.stopped,
    derivers: opts.derivers,
  };
  const startTail = (): void => {
    // runTailRepair never rejects: its failures are an incomplete report.
    runTailRepair(deps)
      .then((report) => {
        logTail(logger, report);
      })
      .catch(() => undefined);
  };
  const { reads, stop } = readsOf(opts);
  return {
    reads,
    rebuild: { repair: async (from) => repairFromArchive(deps, from) },
    quickCheck: (run) =>
      run === null
        ? null
        : async (path) => {
            const outcome = await run(path);
            if (outcome.ok && opts.tailRepair && !wiring.stopped()) {
              startTail();
            }
            return outcome;
          },
    stopReads: stop,
    stopTail: wakeable.wake,
  };
};
