// Store close (S5 R18): refuse new ops, drain, flush meta.put, store_clean_shutdown=1, checkpoint, close connections and archive handles. Safe to call twice.
import type Database from 'better-sqlite3';
import type { Appender } from './archive/appender.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import type { Health } from './health.ts';
import type { Meta } from './meta/meta.ts';
import type { QuickCheck } from './quick-check.ts';
import type { ReadConnection } from './read-conn.ts';
import type { Writer } from './writer/writer.ts';

export type CloseDeps = {
  /** Step 1: from here every new op is refused. */
  readonly refuse: () => void;
  /** S9 R22, step 1: the read pool's stop, awaited before the checkpoint and before any handle closes. */
  readonly stopReads: () => Promise<void>;
  /** S9 R29, step 1: the tail repair reads and queues nothing more. */
  readonly stopTail: () => void;
  /** Resolves when every archive append accepted before `refuse` settled (its listing op is queued by then). */
  readonly appendsSettled: () => Promise<void>;
  readonly writer: Pick<Writer, 'drain' | 'retryNow' | 'state'>;
  readonly meta: Pick<Meta, 'closeFlush' | 'abandonPending'>;
  /** Step 4: `store_clean_shutdown=1`. Rejects when the write failed. */
  readonly markClean: () => Promise<void>;
  readonly health: Pick<Health, 'refreshBytes' | 'close'>;
  readonly quickCheck: QuickCheck | null;
  readonly appender: Pick<Appender, 'close'>;
  readonly db: Database.Database;
  readonly readConn: Pick<ReadConnection, 'close' | 'timed'>;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Steps 2-5. After a failed quick_check (R19) the file is left as it is: no flag, no checkpoint. */
const flush = async (deps: CloseDeps, readsStopped: Promise<void>): Promise<void> => {
  const { writer, logger } = deps;
  await deps.appendsSettled();
  await writer.drain();
  if (writer.state().queued > 0) {
    // A batch waits for its 30000 ms retry: one retry now, close never waits out an outage.
    await writer.retryNow();
    await writer.drain();
  }
  const left = writer.state().queued;
  if (left > 0) {
    // Failure matrix: the writer queue is lost with the process. Waiting for the meta puts in it
    // would wait out the outage, so they are given up and counted.
    logger.error({ queued: left }, 'store close: queued ops lost with the process');
    const keys = deps.meta.abandonPending();
    if (keys > 0) {
      logger.error({ keys }, 'store close: meta puts lost with the process');
    }
  } else {
    await deps.meta.closeFlush();
  }
  if (deps.quickCheck?.failed() === true) {
    return;
  }
  try {
    // Through the ungated writer: step 1 refuses callers, not close itself.
    await deps.markClean();
  } catch (error) {
    logger.error({ error: messageOf(error) }, 'store_clean_shutdown not written');
  }
  // S9 R22: a live worker reader would hold the checkpoint back.
  await readsStopped;
  try {
    deps.db.pragma('wal_checkpoint(TRUNCATE)');
  } catch (error) {
    logger.error({ error: messageOf(error) }, 'store close checkpoint failed');
  }
  await deps.health.refreshBytes();
};

/**
 * R19: a read-only handle in WAL mode holds its shared lock from its first read until it closes, and
 * SQLite skips the close checkpoint while another connection holds one. An idle handle holds none.
 */
const holdReadLock = (deps: CloseDeps): void => {
  try {
    deps.readConn.timed('close.holdReadLock', (db) =>
      db.pragma('schema_version', { simple: true }),
    );
  } catch (error) {
    deps.logger.error({ error: messageOf(error) }, 'store close: read lock not taken');
  }
};

/**
 * Step 6: every handle closes even when an earlier one fails. SQLite checkpoints at the last close:
 * after a failed quick_check (R19) the read-only handle, holding its read lock, closes last, so
 * nothing folds the WAL in.
 */
const release = async (deps: CloseDeps, readsStopped: Promise<void>): Promise<void> => {
  await readsStopped;
  const failed = deps.quickCheck?.failed() === true;
  deps.quickCheck?.cancel();
  deps.health.close();
  const closeRead = (): void => {
    deps.readConn.close();
  };
  const closeWrite = (): void => {
    if (failed) {
      holdReadLock(deps);
    }
    deps.db.close();
  };
  const [first, last] = failed ? [closeWrite, closeRead] : [closeRead, closeWrite];
  try {
    first();
  } finally {
    try {
      last();
    } finally {
      await deps.appender.close();
    }
  }
};

/** R18's order. The lock (step 7) is the opener's: it releases it after this resolves. */
export const createClose = (deps: CloseDeps): (() => Promise<void>) => {
  let closing: Promise<void> | null = null;
  return async () => {
    closing ??= (async () => {
      deps.refuse();
      deps.stopTail();
      const readsStopped = deps.stopReads().catch((error: unknown) => {
        deps.logger.error({ error: messageOf(error) }, 'store close: read pool not stopped');
      });
      try {
        await flush(deps, readsStopped);
      } finally {
        await release(deps, readsStopped);
      }
    })();
    return closing;
  };
};
