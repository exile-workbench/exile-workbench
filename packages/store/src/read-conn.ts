// The read connection (S5 R25): one main-thread read-only connection, each read timed on the monotonic clock, a read over 1000 ms counted and logged.
import Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks, StoreLogger } from './deps.ts';
import type { StoreOpenError } from './errors.ts';

// S5 timers table: the long-read mark, because a long reader holds back WAL checkpoints.
const LONG_READ_MS = 1000;

export type ReadConnection = {
  readonly db: Database.Database;
  /** Runs `read` and times it on `clocks.monoMs()`: over 1000 ms raises `longReads` and logs `name`. */
  readonly timed: <T>(name: string, read: (db: Database.Database) => T) => T;
  /** Reads over 1000 ms since the connection was made (StoreHealth.longReads). */
  readonly longReads: () => number;
  /** S9 R21: a pool worker's read over 1000 ms, already logged by the pool: only counted here. */
  readonly note: (name: string, ms: number) => void;
  /** Closes the handle when this connection opened it, a wrapped handle stays open. */
  readonly close: () => void;
};

type ConnectionDeps = {
  readonly db: Database.Database;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
};

const connectionOf = (deps: ConnectionDeps, close: () => void): ReadConnection => {
  const { db, clocks, logger } = deps;
  let longReads = 0;
  return {
    db,
    timed: (name, read) => {
      const start = clocks.monoMs();
      try {
        return read(db);
      } finally {
        const ms = clocks.monoMs() - start;
        if (ms > LONG_READ_MS) {
          longReads += 1;
          logger.warn({ query: name, ms }, 'store long read');
        }
      }
    },
    longReads: () => longReads,
    note: () => {
      longReads += 1;
    },
    close,
  };
};

const openError = (path: string, error: unknown): Result<never, StoreOpenError> => {
  const detail = error instanceof Error ? error.message : String(error);
  return { ok: false, error: { code: 'store.open', detail: `read connection ${path}: ${detail}` } };
};

/** Opens `path` read-only with `query_only=1` (R25). */
export const openReadConnection = (
  path: string,
  clocks: StoreClocks,
  logger: StoreLogger,
): Result<ReadConnection, StoreOpenError> => {
  let db: Database.Database | null = null;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
    db.pragma('query_only = 1');
    const opened = db;
    const close = (): void => {
      if (opened.open) {
        opened.close();
      }
    };
    return { ok: true, value: connectionOf({ db: opened, clocks, logger }, close) };
  } catch (error) {
    db?.close();
    return openError(path, error);
  }
};

/** Times reads on a handle already open: a memory database cannot open a second connection. Pragmas are left as they are. */
export const wrapReadConnection = (
  db: Database.Database,
  clocks: StoreClocks,
  logger: StoreLogger,
): ReadConnection =>
  connectionOf({ db, clocks, logger }, () => {
    // The wrapped handle belongs to its opener.
  });
