// The cross-process lock the e2e files take around build-overlay.mjs (overlay-app.ts buildOverlay): a file holding the
// owner's pid, made only when absent. An e2e file reusing the build holds it for ms, so under parallel files a release
// lands between a failed create and the reads that judge the holder. The file operations, clock and liveness enter as
// deps (build-lock.test.ts forces each interleaving). Exports takeLock, lockDeps and their types.
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createClock, type Clock } from '../../src/adapters/clock.ts';

/** The poll on a held lock: short beside a build (~10 s, the waiters start right after it), idle CPU between polls. */
export const LOCK_WAIT_MS = 500;
/** Immediate retries after a released or stale lock before one poll: a peer that re-takes it at once is churning. */
const AGAIN_IN_A_ROW = 3;
/** The EPERM retries of one take: a pending delete clears in ms, a folder that refuses writes never does. */
export const RELEASE_TRIES = 20;
/** A takeover holds its steal file for three file operations: one older than this is a crashed waiter's leftover. */
export const STEAL_STALE_MS = 5000;

/** The lock file's operations; `create` fails with EEXIST when the file is there. */
export type LockFs = {
  readonly create: (lock: string, text: string) => void;
  readonly mtimeMs: (lock: string) => number;
  readonly read: (lock: string) => string;
  readonly remove: (lock: string) => void;
};

export type LockDeps = {
  readonly fs: LockFs;
  readonly clock: Pick<Clock, 'nowMs' | 'wait'>;
  readonly isAlive: (pid: number) => boolean;
  readonly pid: number;
};

const isCode = (e: unknown, code: string): boolean =>
  e instanceof Error && 'code' in e && e.code === code;

/** True while the process runs (signal 0 checks, sends nothing); EPERM means it runs under another user. */
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return !isCode(e, 'ESRCH');
  }
};

/** The real file system, clock and process table. */
export const lockDeps = (): LockDeps => ({
  fs: {
    create: (lock, text) => {
      writeFileSync(lock, text, { flag: 'wx' });
    },
    mtimeMs: (lock) => statSync(lock).mtimeMs,
    read: (lock) => readFileSync(lock, 'utf8'),
    remove: (lock) => {
      rmSync(lock, { force: true });
    },
  },
  clock: createClock(),
  isAlive,
  pid: process.pid,
});

/** The lock as found after a failed create: held, gone (released since), or on Windows still being deleted (EPERM). */
type Found =
  | { readonly kind: 'held'; readonly mtimeMs: number; readonly text: string }
  | { readonly kind: 'gone' }
  | { readonly kind: 'deleting'; readonly error: unknown };

/**
 * Stat, read, stat: a peer that replaced the file between the stat and the read (an old mtime beside a fresh owner's
 * pid, a torn read) shows as a changed mtime and is read again, never judged.
 */
const findLock = (lock: string, fs: LockFs): Found | { readonly kind: 'changed' } => {
  try {
    const mtimeMs = fs.mtimeMs(lock);
    const text = fs.read(lock);
    return fs.mtimeMs(lock) === mtimeMs ? { kind: 'held', mtimeMs, text } : { kind: 'changed' };
  } catch (e) {
    if (isCode(e, 'ENOENT')) {
      return { kind: 'gone' };
    }
    if (isCode(e, 'EPERM')) {
      return { kind: 'deleting', error: e };
    }
    throw e;
  }
};

type Take = { readonly lock: string; readonly staleMs: number; readonly deps: LockDeps };

/**
 * A held lock may be taken over when its owner is dead or it is older than `staleMs` (longer than any build). An empty
 * one is a peer between its create and its write, judged by age alone.
 */
const isStale = (
  held: { readonly mtimeMs: number; readonly text: string },
  take: Take,
): boolean => {
  const old = take.deps.clock.nowMs() - held.mtimeMs > take.staleMs;
  return held.text === '' ? old : ownerGone(held.text, take.deps) || old;
};

/** The pid a lock or steal file names runs no more (or the text is no pid). */
const ownerGone = (text: string, deps: LockDeps): boolean => {
  const owner = Number(text);
  return !Number.isInteger(owner) || owner <= 0 || !deps.isAlive(owner);
};

/** After a refused create: create again now, poll first, or poll on a pending delete. */
type Next =
  | { readonly kind: 'again' }
  | { readonly kind: 'poll' }
  | { readonly kind: 'deleting'; readonly error: unknown };
const AGAIN = { kind: 'again' } as const satisfies Next;
const POLL = { kind: 'poll' } as const satisfies Next;

const afterRefusal = (e: unknown, take: Take): Next => {
  const { lock, deps } = take;
  if (isCode(e, 'EPERM')) {
    return { kind: 'deleting', error: e };
  }
  if (!isCode(e, 'EEXIST')) {
    throw new Error(`the build lock ${lock} could not be made`, { cause: e });
  }
  const found = findLock(lock, deps.fs);
  if (found.kind !== 'held') {
    return found.kind === 'deleting' ? found : AGAIN;
  }
  return isStale(found, take) ? takeOver(take) : POLL;
};

/**
 * The steal file's take refused: a peer is taking over now (poll), or a crashed one left it, removed only when it is
 * old AND its pid is dead (an empty one by age alone): a slow but live stealer keeps it.
 */
const afterStealRefusal = (e: unknown, take: Take): Next => {
  const { lock, deps } = take;
  if (isCode(e, 'EPERM')) {
    return { kind: 'deleting', error: e };
  }
  if (!isCode(e, 'EEXIST')) {
    throw new Error(`the build lock's steal file ${stealOf(lock)} could not be made`, { cause: e });
  }
  // Read as the lock is: released since (again), still being deleted (EPERM: deleting), or torn (again).
  const found = findLock(stealOf(lock), deps.fs);
  if (found.kind !== 'held') {
    return found.kind === 'deleting' ? found : AGAIN;
  }
  const old = deps.clock.nowMs() - found.mtimeMs > STEAL_STALE_MS;
  if (old && (found.text === '' || ownerGone(found.text, deps))) {
    deps.fs.remove(stealOf(lock));
    return AGAIN;
  }
  return POLL;
};

/** Removes the steal file only while it still holds our pid: a peer that took it since keeps its own. */
const releaseSteal = (steal: string, deps: LockDeps): void => {
  let text: string;
  try {
    text = deps.fs.read(steal);
  } catch (e) {
    // Gone or being deleted: nothing of ours is left to remove.
    if (isCode(e, 'ENOENT') || isCode(e, 'EPERM')) {
      return;
    }
    throw e;
  }
  if (text === String(deps.pid)) {
    deps.fs.remove(steal);
  }
};

const stealOf = (lock: string): string => `${lock}.steal`;

/**
 * Two waiters that judged one stale lock would both remove it and both create it. Only the holder of the steal file
 * (made only when absent) removes the lock, after reading it again under that file; our steal file goes on every path.
 */
const takeOver = (take: Take): Next => {
  const { lock, deps } = take;
  const steal = stealOf(lock);
  try {
    deps.fs.create(steal, String(deps.pid));
  } catch (e) {
    return afterStealRefusal(e, take);
  }
  try {
    const found = findLock(lock, deps.fs);
    if (found.kind === 'deleting') {
      return found;
    }
    if (found.kind !== 'held') {
      return AGAIN;
    }
    if (!isStale(found, take)) {
      return POLL;
    }
    deps.fs.remove(lock);
    return AGAIN;
  } finally {
    releaseSteal(steal, deps);
  }
};

/** Takes the lock, waiting while a live owner holds it; a lock older than `staleMs` (longer than any build) is taken over. */
export const takeLock = async (
  lock: string,
  staleMs: number,
  deps: LockDeps = lockDeps(),
): Promise<void> => {
  const take: Take = { lock, staleMs, deps };
  let deleting = 0;
  let again = 0;
  for (;;) {
    let next: Next;
    try {
      deps.fs.create(lock, String(deps.pid));
      return;
    } catch (e) {
      next = afterRefusal(e, take);
    }
    if (next.kind === 'deleting') {
      if (deleting >= RELEASE_TRIES) {
        throw new Error(
          `the build lock ${lock} is still refused after ${String(RELEASE_TRIES)} tries`,
          {
            cause: next.error,
          },
        );
      }
      deleting += 1;
    } else {
      // Only consecutive pending deletes count: each one that cleared ends its own series.
      deleting = 0;
    }
    // A churning peer can answer "again" without end: a synchronous spin would starve every timer of this worker.
    again = next.kind === 'again' ? again + 1 : 0;
    if (next.kind !== 'again' || again >= AGAIN_IN_A_ROW) {
      again = 0;
      await deps.clock.wait(LOCK_WAIT_MS);
    }
  }
};
