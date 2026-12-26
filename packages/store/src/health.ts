// Store health (S5 R21): health() from memory only, bytes refreshed on a monotonic timer and after checkpoints, and S3's writable check.
import type { Result, StoreHealth } from '@exile-workbench/contracts';
import type { Appender } from './archive/appender.ts';
import type { ArchiveFs } from './archive/port.ts';
import type { ArchiveReader } from './archive/reader.ts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import type { MetaCounters } from './meta/meta.ts';
import type { ReadConnection } from './read-conn.ts';
import type { Writer } from './writer/writer.ts';

// S5 timers table: health().bytes refreshes every 30000 ms of monotonic time.
const BYTES_REFRESH_MS = 30_000;
// S5 R21: the dataDir volume needs 64 MiB free before the store calls itself writable again.
const MIN_FREE_BYTES = 67_108_864;
const PROBE_STREAM = 'store-probe';

type QuickCheckState = StoreHealth['quickCheck'];

export type HealthDeps = {
  readonly writer: Pick<Writer, 'state' | 'retryNow' | 'noteAppend' | 'writableChecked'>;
  readonly appender: Pick<Appender, 'append' | 'counters'>;
  readonly reader: Pick<ArchiveReader, 'unreadableLines'>;
  readonly readConn: Pick<ReadConnection, 'longReads'>;
  readonly fs: Pick<ArchiveFs, 'freeBytes'>;
  readonly meta: () => MetaCounters;
  /** Bytes of the state file plus its WAL. Called by the refresh only, never by health(). */
  readonly statBytes: () => Promise<number>;
  readonly path: string;
  readonly cleanStart: boolean;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
};

export type Health = {
  /** From memory only (R21): no disk read, no statBytes call. */
  readonly health: () => StoreHealth;
  /** S3's ArchiveWritable (R21). */
  readonly writableCheck: (signal: AbortSignal) => Promise<boolean>;
  /** Re-reads bytes now (after a checkpoint). */
  readonly refreshBytes: () => Promise<void>;
  readonly setQuickCheck: (state: QuickCheckState) => void;
  /** Stops the refresh timer. */
  readonly close: () => void;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type Size = Pick<StoreHealth, 'bytes' | 'reachable' | 'checkedAtMs' | 'error'>;

type SizeTracker = {
  readonly current: () => Size;
  readonly refresh: () => Promise<void>;
  readonly close: () => void;
};

/** bytes, reachable, checkedAtMs, error: refreshed every 30000 ms of monotonic time and on demand, read from memory. */
const trackSize = (deps: HealthDeps): SizeTracker => {
  const { clocks, logger } = deps;
  // Until the first refresh lands the file is not known reachable.
  let size: Size = { bytes: 0, reachable: false, checkedAtMs: 0, error: null };
  let cancelTimer: (() => void) | null = null;
  let closed = false;

  const refresh = async (): Promise<void> => {
    try {
      const bytes = await deps.statBytes();
      size = { bytes, reachable: true, checkedAtMs: clocks.nowMs(), error: null };
    } catch (error) {
      const detail = messageOf(error);
      logger.warn({ path: deps.path, error: detail }, 'store size read failed');
      size = { ...size, reachable: false, checkedAtMs: clocks.nowMs(), error: detail };
    }
  };

  const arm = (): void => {
    if (closed) {
      return;
    }
    cancelTimer = clocks.setTimeout(() => {
      cancelTimer = null;
      // refresh records its own failure in `size`: the catch only satisfies the promise rule.
      refresh()
        .catch(() => undefined)
        .finally(arm);
    }, BYTES_REFRESH_MS);
  };
  arm();

  return {
    current: () => size,
    refresh,
    close: () => {
      closed = true;
      cancelTimer?.();
      cancelTimer = null;
    },
  };
};

const freeReadFailed = (error: unknown): Result<number, string> => ({
  ok: false,
  error: messageOf(error),
});

const readFree = async (fs: HealthDeps['fs']): Promise<Result<number, string>> => {
  try {
    return { ok: true, value: await fs.freeBytes() };
  } catch (error) {
    return freeReadFailed(error);
  }
};

/** R21: one probe line, its success clears the append outage through the writer. */
const probe = async (deps: HealthDeps, signal: AbortSignal): Promise<boolean> => {
  const line = JSON.stringify({ v: 1, ts: deps.clocks.nowMs(), probe: true });
  const appended = await deps.appender.append(PROBE_STREAM, line, signal);
  if (!appended.ok) {
    deps.logger.warn({ cause: appended.error.cause }, 'store probe append failed');
    return false;
  }
  deps.writer.noteAppend(true, `${appended.value.file}@${String(appended.value.offset)}`);
  return true;
};

/** R21: true at once when writable, else a batch retry, the free-space floor and one probe append. */
const checkWritable = async (deps: HealthDeps, signal: AbortSignal): Promise<boolean> => {
  const { writer, logger } = deps;
  if (writer.state().writable) {
    return true;
  }
  await writer.retryNow();
  const free = await readFree(deps.fs);
  if (!free.ok) {
    logger.warn({ error: free.error }, 'store free-space read failed');
    return false;
  }
  if (free.value < MIN_FREE_BYTES) {
    logger.warn({ free: free.value }, 'store volume below the free-space floor');
    return false;
  }
  if (!(await probe(deps, signal))) {
    return false;
  }
  // A lone durable failure ends here, a failing batch only at its commit.
  writer.writableChecked();
  return writer.state().writable;
};

export const createHealth = (deps: HealthDeps): Health => {
  const size = trackSize(deps);
  let quickCheck: QuickCheckState = 'pending';
  return {
    health: () => ({
      ...deps.writer.state(),
      tornTails: deps.appender.counters().tornTails,
      unreadableLines: deps.reader.unreadableLines(),
      longReads: deps.readConn.longReads(),
      meta: deps.meta(),
      cleanStart: deps.cleanStart,
      quickCheck,
      path: deps.path,
      ...size.current(),
    }),
    writableCheck: async (signal) => checkWritable(deps, signal),
    refreshBytes: size.refresh,
    setQuickCheck: (state) => {
      quickCheck = state;
    },
    close: size.close,
  };
};
