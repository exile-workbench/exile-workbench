// daemon.lock (S5 R2): an exclusive SQLite lock held from open to close; a non-database lock file is moved aside, never deleted.
import Database from 'better-sqlite3';
// eslint-disable-next-line no-restricted-imports -- packages have no fs adapter: the store creates dataDir and moves a bad daemon.lock aside here only (S5 R2)
import { linkSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Result } from '@exile-workbench/contracts';

/** The lock's own failures: a subset of errors.ts's StoreOpenError. */
export type LockError = {
  readonly code: 'store.locked' | 'store.data_dir' | 'store.open';
  readonly detail: string;
};

export type Lock = { readonly release: () => void };

/**
 * One store opened on a held lock (S25 R5): `leave` once it closed, or at once when its open failed. `holderClosing`
 * answers true once the holder's close began: an open that finishes after it has no closer left (fix-round W1).
 */
export type Enlisted = { readonly leave: () => void; readonly holderClosing: () => boolean };

/**
 * The holder store's daemon.lock as a second open takes it (S25 R3-R5): opaque outside the store.
 * `enlist` answers null once the holder's close began, so no store opens on a lock about to go.
 */
export type HeldLock = { readonly enlist: () => Enlisted | null };

/** The holder's side of a shared lock: the handle it hands out, and its release after every enlisted store left. */
export type SharedLock = {
  readonly held: HeldLock;
  readonly releaseAfterShared: (closeHolder: () => Promise<void>) => Promise<void>;
};

/** S25 R5: the holder's close waits for every store enlisted on its lock to close, closes itself, then releases. */
export const shareLock = (lock: Lock): SharedLock => {
  const open = new Set<Promise<undefined>>();
  const state = { closing: false };
  const enlist = (): Enlisted | null => {
    if (state.closing) {
      return null;
    }
    const left = Promise.withResolvers<undefined>();
    open.add(left.promise);
    return {
      leave: () => {
        open.delete(left.promise);
        left.resolve(undefined);
      },
      holderClosing: () => state.closing,
    };
  };
  const releaseAfterShared = async (closeHolder: () => Promise<void>): Promise<void> => {
    state.closing = true;
    try {
      // No store enlisted: the holder's close starts in this call, so an op handed after it is refused (S5 R18 step 1).
      if (open.size > 0) {
        await Promise.all(open);
      }
      await closeHolder();
    } finally {
      lock.release();
    }
  };
  return { held: { enlist }, releaseAfterShared };
};

/** The store's view of the injected clock: the store has no timer or clock of its own. */
export type StoreClock = {
  readonly monoMs: () => number;
  readonly sleep: (ms: number) => Promise<void>;
};

export type LockOptions = {
  readonly dataDir: string;
  readonly clock: StoreClock;
};

const LOCK_FILE = 'daemon.lock';
const BAD_NAME_TRIES = 10;
// S5 R2: a held lock is retried every 250 ms until 10000 ms have passed on the monotonic clock.
const RETRY_MS = 250;
const LOCK_TIMEOUT_MS = 10_000;

const errorCode = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const failure = (code: LockError['code'], detail: string): Result<never, LockError> => ({
  ok: false,
  error: { code, detail },
});

/** One lock try's outcome: the lock, a refusal, a file that is not a database, or a held lock. */
export type Attempt =
  | Result<Lock, LockError>
  | { readonly ok: false; readonly notADatabase: true }
  | { readonly ok: false; readonly busy: true };

// One try: open, exclusive locking mode, one write transaction. Busy timeout 0: a held lock fails at
// once and the caller retries without blocking the event loop. Every failure closes the handle.
const tryLock = (path: string): Attempt => {
  let db: Database.Database | undefined;
  try {
    db = new Database(path, { timeout: 0 });
    db.pragma('locking_mode = EXCLUSIVE');
    db.exec('BEGIN EXCLUSIVE; PRAGMA user_version = 1; COMMIT;');
  } catch (error) {
    db?.close();
    return mapLockError(path, error);
  }
  const held = db;
  return { ok: true, value: { release: () => held.close() } };
};

const mapLockError = (path: string, error: unknown): Attempt => {
  const code = errorCode(error);
  switch (code) {
    case 'SQLITE_NOTADB':
      return { ok: false, notADatabase: true };
    case 'SQLITE_BUSY':
    case 'SQLITE_LOCKED':
      return { ok: false, busy: true };
    case 'SQLITE_CANTOPEN':
    case 'SQLITE_READONLY':
    case 'SQLITE_PERM':
    case 'SQLITE_AUTH':
      return failure('store.data_dir', `${path}: ${code} ${messageOf(error)}`);
    default:
      return failure('store.open', `${path}: ${code} ${messageOf(error)}`);
  }
};

// Moves daemon.lock to daemon.lock.bad-<ts> without ever replacing a file: link to a free name (fails
// on an existing one), then drop the old name. <ts> is the bad file's mtime: the store has no clock.
const moveAside = (path: string): Result<string, LockError> => {
  try {
    const ts = String(Math.trunc(statSync(path).mtimeMs));
    for (let n = 0; n < BAD_NAME_TRIES; n += 1) {
      const target = n === 0 ? `${path}.bad-${ts}` : `${path}.bad-${ts}-${String(n)}`;
      if (tryLink(path, target)) {
        unlinkSync(path);
        return { ok: true, value: target };
      }
    }
    return failure('store.open', `${path} is not a database and no free .bad-${ts} name`);
  } catch (error) {
    return failure(
      'store.open',
      `${path} is not a database and was not moved: ${messageOf(error)}`,
    );
  }
};

const tryLink = (from: string, to: string): boolean => {
  try {
    linkSync(from, to);
    return true;
  } catch (error) {
    if (errorCode(error) === 'EEXIST') {
      return false;
    }
    throw error;
  }
};

const ensureDataDir = (dataDir: string): Result<true, LockError> => {
  try {
    mkdirSync(dataDir, { recursive: true });
    return { ok: true, value: true };
  } catch (error) {
    return failure('store.data_dir', `${dataDir}: ${messageOf(error)}`);
  }
};

type Settled = Result<Lock, LockError> | { readonly ok: false; readonly notADatabase: true };

// S5 R2: tries at 0, 250, ... ms; store.locked once 10000 ms have passed on the monotonic clock since
// startMs. One window covers the whole open: the retry after a bad lock moved aside continues it.
type RetryWindow = {
  readonly path: string;
  readonly clock: StoreClock;
  readonly startMs: number;
  readonly attemptAt: (path: string) => Attempt;
};

const lockWithRetry = async ({
  path,
  clock,
  startMs,
  attemptAt,
}: RetryWindow): Promise<Settled> => {
  for (;;) {
    const attempt = attemptAt(path);
    if (attempt.ok || !('busy' in attempt)) {
      return attempt;
    }
    const waitedMs = clock.monoMs() - startMs;
    if (waitedMs >= LOCK_TIMEOUT_MS) {
      const waited = String(Math.round(waitedMs));
      return failure('store.locked', `${path} is held by another process (waited ${waited} ms)`);
    }
    await clock.sleep(Math.min(RETRY_MS, LOCK_TIMEOUT_MS - waitedMs));
  }
};

/** acquireLock with the lock try injected: the seam the retry window's bound is tested through. */
export const acquireLockWith = async (
  opts: LockOptions,
  attemptAt: (path: string) => Attempt,
): Promise<Result<Lock, LockError>> => {
  const dir = ensureDataDir(opts.dataDir);
  if (!dir.ok) {
    return dir;
  }
  const path = join(opts.dataDir, LOCK_FILE);
  const window: RetryWindow = { path, clock: opts.clock, startMs: opts.clock.monoMs(), attemptAt };
  const first = await lockWithRetry(window);
  if (first.ok || !('notADatabase' in first)) {
    return first;
  }
  const moved = moveAside(path);
  if (!moved.ok) {
    return moved;
  }
  const second = await lockWithRetry(window);
  if (second.ok || !('notADatabase' in second)) {
    return second;
  }
  return failure('store.open', `${path} is not a database after moving the bad one aside`);
};

export const acquireLock = async (opts: LockOptions): Promise<Result<Lock, LockError>> =>
  acquireLockWith(opts, tryLock);
