// @layer unit. The e2e build lock (build-lock.ts takeLock) on an in-memory lock file whose peer acts at a forced point:
// each interleaving of the gate's panel-render ENOENT (11.12.2026) and its Windows EPERM forms runs in order, on a fake
// clock, with no real race, file or timer.
import { describe, expect, it } from 'vitest';
import {
  LOCK_WAIT_MS,
  RELEASE_TRIES,
  STEAL_STALE_MS,
  takeLock,
  type LockDeps,
} from './build-lock.ts';

const LOCK = 'B:/repo/.build/overlay-build.lock';
const STEAL = `${LOCK}.steal`;
const STALE_MS = 600_000;
const ME = 42;
const PEER = 7;
/** A pid no process runs: its lock is stale at any age. */
const DEAD = 9;
const LOOP_GUARD = 200;

type File = { text: string; mtimeMs: number };
/** The lock file and the steal file a takeover holds. */
type Model = { file: File | null; steal: File | null };
/** The peer's moves a hook may make. */
type Peer = { readonly release: () => void; readonly take: () => void };
type Hook = (peer: Peer) => void;
/** The lock file's operations a hook may precede, and the steal file's stat. */
type Op = 'create' | 'read' | 'remove' | 'stealMtime';

const errno = (code: string): Error => Object.assign(new Error(`${code}: forced`), { code });

/** A lock file in memory; a hook queued for an op runs just before that op (the peer's move at that point). */
const world = (
  files: File | Model | null,
  hooks: Partial<Record<Op, Hook[]>>,
  alive: (pid: number) => boolean = () => true,
) => {
  // A lone file is the lock; both files come as a Model.
  const model: Model =
    files !== null && 'steal' in files ? { ...files } : { file: files, steal: null };
  const waits: number[] = [];
  const removes: string[] = [];
  /** The take's create and wait calls, in order. */
  const events: ('create' | 'wait')[] = [];
  const clock = { t: 0 };
  let creates = 0;
  const peer: Peer = {
    release: () => {
      model.file = null;
    },
    take: () => {
      model.file = peerLock(clock.t);
    },
  };
  const hook = (op: Op): void => {
    hooks[op]?.shift()?.(peer);
  };
  const slot = (path: string): 'file' | 'steal' => {
    if (path === LOCK) {
      return 'file';
    }
    if (path === STEAL) {
      return 'steal';
    }
    throw new Error(`takeLock touched ${path}`);
  };
  const held = (path: string): File => {
    const found = model[slot(path)];
    if (found === null) {
      throw errno('ENOENT');
    }
    return found;
  };
  const deps: LockDeps = {
    fs: {
      create: (path, text) => {
        if (slot(path) === 'file') {
          creates += 1;
          events.push('create');
          if (creates > LOOP_GUARD) {
            throw new Error('takeLock looped without end');
          }
          hook('create');
        }
        if (model[slot(path)] !== null) {
          throw errno('EEXIST');
        }
        model[slot(path)] = { text, mtimeMs: clock.t };
      },
      mtimeMs: (path) => {
        if (slot(path) === 'steal') {
          hook('stealMtime');
        }
        return held(path).mtimeMs;
      },
      read: (path) => {
        if (slot(path) === 'file') {
          hook('read');
        }
        return held(path).text;
      },
      remove: (path) => {
        if (slot(path) === 'file') {
          hook('remove');
        }
        removes.push(path);
        model[slot(path)] = null;
      },
    },
    clock: {
      nowMs: () => clock.t,
      wait: async (ms) => {
        waits.push(ms);
        events.push('wait');
        clock.t += ms;
        return Promise.resolve();
      },
    },
    isAlive: alive,
    pid: ME,
  };
  return { model, waits, removes, events, deps };
};

const peerLock = (mtimeMs = 0): File => ({ text: String(PEER), mtimeMs });
const release: Hook = (peer) => {
  peer.release();
};
const keep: Hook = () => undefined;
const retake: Hook = (peer) => {
  peer.take();
};
const throwing =
  (e: Error): Hook =>
  () => {
    throw e;
  };
const deleting =
  (e: Error): Hook =>
  (peer) => {
    peer.release();
    throw e;
  };
const ours = { text: String(ME) } as const;

describe('takeLock, the e2e build lock', () => {
  it('a lock its peer releases between the refused create and the read is not stale: no removal, no wait, the next create takes it', async () => {
    const w = world(peerLock(), { read: [release] });
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.model.file).toMatchObject(ours);
    expect(w.removes).toEqual([]);
    expect(w.waits).toEqual([]);
  });

  it('EPERM on the read (a delete still pending) waits one poll and the create is retried', async () => {
    const w = world(peerLock(), { read: [deleting(errno('EPERM'))] });
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.model.file).toMatchObject(ours);
    expect(w.removes).toEqual([]);
    expect(w.waits).toEqual([LOCK_WAIT_MS]);
  });

  it('EPERM on the create (a delete still pending) waits one poll per answer and the create is retried', async () => {
    const w = world(null, { create: [throwing(errno('EPERM')), throwing(errno('EPERM'))] });
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.model.file).toMatchObject(ours);
    expect(w.waits).toEqual([LOCK_WAIT_MS, LOCK_WAIT_MS]);
  });

  it('EPERM on every create rejects after the cap of tries with the last EPERM as the cause', async () => {
    const errors = Array.from({ length: RELEASE_TRIES + 1 }, () => errno('EPERM'));
    const w = world(null, { create: errors.map(throwing) });
    const taking = takeLock(LOCK, STALE_MS, w.deps);
    await expect(taking).rejects.toThrow(
      `the build lock ${LOCK} is still refused after ${String(RELEASE_TRIES)} tries`,
    );
    await expect(taking).rejects.toHaveProperty('cause', errors[RELEASE_TRIES]);
    expect(w.waits).toHaveLength(RELEASE_TRIES);
    expect(w.model.file).toBeNull();
  });

  it('EPERM on every read of a held lock rejects after the cap of tries with the last EPERM as the cause, the lock untouched', async () => {
    const errors = Array.from({ length: RELEASE_TRIES + 1 }, () => errno('EPERM'));
    const w = world(peerLock(), { read: errors.map(throwing) });
    const taking = takeLock(LOCK, STALE_MS, w.deps);
    await expect(taking).rejects.toThrow(
      `the build lock ${LOCK} is still refused after ${String(RELEASE_TRIES)} tries`,
    );
    await expect(taking).rejects.toHaveProperty('cause', errors[RELEASE_TRIES]);
    expect(w.waits).toHaveLength(RELEASE_TRIES);
    expect(w.removes).toEqual([]);
    expect(w.model.file).toEqual(peerLock());
  });

  it('an empty lock younger than the stale age (a peer between its create and its write) is not stolen: one poll, then the released lock is taken', async () => {
    const w = world({ text: '', mtimeMs: 0 }, { create: [keep, release] });
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.removes).toEqual([]);
    expect(w.waits).toEqual([LOCK_WAIT_MS]);
    expect(w.model.file).toMatchObject(ours);
  });

  it('an empty lock older than the stale age is removed and taken at once', async () => {
    const w = world({ text: '', mtimeMs: -(STALE_MS + 1) }, {});
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.removes).toEqual([LOCK, STEAL]);
    expect(w.waits).toEqual([]);
    expect(w.model.file).toMatchObject(ours);
  });

  it('a live peer holding the lock is never stolen: the take polls until the peer releases', async () => {
    const w = world(peerLock(), { create: [keep, keep, keep, release] }, (pid) => pid === PEER);
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.removes).toEqual([]);
    expect(w.waits).toEqual([LOCK_WAIT_MS, LOCK_WAIT_MS, LOCK_WAIT_MS]);
    expect(w.model.file).toMatchObject(ours);
  });

  it('a dead peer whose lock is older than the stale age is removed and the lock taken at once', async () => {
    const w = world(peerLock(-(STALE_MS + 1)), {}, () => false);
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.removes).toEqual([LOCK, STEAL]);
    expect(w.waits).toEqual([]);
    expect(w.model.file).toMatchObject(ours);
  });

  it('a folder that refuses writes (EACCES on the create) rejects at once with the refusal as the cause, no poll', async () => {
    const refused = errno('EACCES');
    const w = world(null, { create: [throwing(refused)] });
    const taking = takeLock(LOCK, STALE_MS, w.deps);
    await expect(taking).rejects.toThrow(`the build lock ${LOCK} could not be made`);
    await expect(taking).rejects.toHaveProperty('cause', refused);
    expect(w.waits).toEqual([]);
  });

  it('a peer that takes the lock again after every release (an endless churner) gets a poll after three immediate retries, never a spin', async () => {
    const w = world(peerLock(), {
      create: Array.from({ length: LOOP_GUARD + 1 }, () => retake),
      read: Array.from({ length: LOOP_GUARD + 1 }, () => release),
    });
    // The loop guard ends the endless churn; takeLock reports it as a create that could not be made.
    await expect(takeLock(LOCK, STALE_MS, w.deps)).rejects.toMatchObject({
      cause: { message: 'takeLock looped without end' },
    });
    expect(w.events.slice(0, 9)).toEqual([
      'create',
      'create',
      'create',
      'wait',
      'create',
      'create',
      'create',
      'wait',
      'create',
    ]);
    expect(w.waits).toHaveLength(Math.floor(LOOP_GUARD / 3));
  });

  it('two waiters that both judge a dead lock stale: one takes it over, the other waits while the winner holds it', async () => {
    const other = 43;
    const outcome: { b: 'pending' | 'held' } = { b: 'pending' };
    let b: Promise<void> = Promise.resolve();
    // The second waiter's poll, held until the test releases it.
    const poll = Promise.withResolvers<undefined>();
    const w = world(
      { text: String(DEAD), mtimeMs: 0 },
      {
        // The second waiter runs its whole take just before the first one removes the dead lock.
        remove: [
          () => {
            b = takeLock(LOCK, STALE_MS, {
              ...w.deps,
              pid: other,
              clock: {
                nowMs: w.deps.clock.nowMs,
                wait: async () => {
                  await poll.promise;
                },
              },
            }).then(() => {
              outcome.b = 'held';
            });
          },
        ],
      },
      (pid) => pid !== DEAD,
    );
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.model.file).toMatchObject(ours);
    expect(outcome.b).toBe('pending');
    // The winner releases; the waiter's next poll takes the lock.
    w.model.file = null;
    poll.resolve(undefined);
    await b;
    expect(w.model.file).toMatchObject({ text: String(other) });
    expect(w.model.steal).toBeNull();
  });

  it('a live peer that replaces a stale lock between its stat and its read (a torn read) is not stolen: the take waits for its release', async () => {
    const w = world(
      { text: String(DEAD), mtimeMs: -(STALE_MS + 1) },
      { read: [retake], create: [keep, keep, release] },
      (pid) => pid !== DEAD,
    );
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.removes).not.toContain(LOCK);
    expect(w.waits).toEqual([LOCK_WAIT_MS]);
    expect(w.model.file).toMatchObject(ours);
  });

  it('a steal file a crashed waiter left behind, older than its short age, is removed and the dead lock taken over', async () => {
    const w = world(
      {
        file: { text: String(DEAD), mtimeMs: -(STALE_MS + 1) },
        steal: { text: String(DEAD), mtimeMs: -(STEAL_STALE_MS + 1) },
      },
      {},
      (pid) => pid !== DEAD,
    );
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.removes).toEqual([STEAL, LOCK, STEAL]);
    expect(w.model.file).toMatchObject(ours);
    expect(w.model.steal).toBeNull();
  });

  it('a read that fails under the steal file rejects the take and still removes the steal file, the lock untouched', async () => {
    const refused = errno('EACCES');
    const w = world(
      { text: String(DEAD), mtimeMs: 0 },
      { read: [keep, throwing(refused)] },
      (pid) => pid !== DEAD,
    );
    await expect(takeLock(LOCK, STALE_MS, w.deps)).rejects.toBe(refused);
    expect(w.removes).toEqual([STEAL]);
    expect(w.model.steal).toBeNull();
    expect(w.model.file).toEqual({ text: String(DEAD), mtimeMs: 0 });
  });

  it('a live peer holding a steal file older than its short age (a slow takeover) is not robbed: the take polls', async () => {
    const w = world(
      {
        file: { text: String(DEAD), mtimeMs: -(STALE_MS + 1) },
        steal: { text: String(PEER), mtimeMs: -(STEAL_STALE_MS + 1) },
      },
      { create: [keep, release] },
      (pid) => pid !== DEAD,
    );
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.removes).toEqual([]);
    expect(w.waits).toEqual([LOCK_WAIT_MS]);
    expect(w.model.file).toMatchObject(ours);
  });

  it('a steal file a peer replaced while the take held it is left to that peer: only our own pid is removed', async () => {
    const theirs = { text: String(PEER), mtimeMs: 0 };
    const w = world(
      { text: String(DEAD), mtimeMs: 0 },
      {
        remove: [
          () => {
            w.model.steal = theirs;
          },
        ],
      },
      (pid) => pid !== DEAD,
    );
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.removes).toEqual([LOCK]);
    expect(w.model.steal).toEqual(theirs);
    expect(w.model.file).toMatchObject(ours);
  });

  it('EPERM on the steal file stat (a delete still pending) waits one poll, then the dead lock is taken over', async () => {
    const w = world(
      {
        file: { text: String(DEAD), mtimeMs: -(STALE_MS + 1) },
        steal: { text: String(PEER), mtimeMs: 0 },
      },
      {
        stealMtime: [
          () => {
            w.model.steal = null;
            throw errno('EPERM');
          },
        ],
      },
      (pid) => pid !== DEAD,
    );
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.waits).toEqual([LOCK_WAIT_MS]);
    expect(w.removes).toEqual([LOCK, STEAL]);
    expect(w.model.file).toMatchObject(ours);
  });

  it('a young steal file (a peer taking over right now) is not removed: the take polls', async () => {
    const w = world(
      {
        file: { text: String(DEAD), mtimeMs: -(STALE_MS + 1) },
        steal: { text: String(PEER), mtimeMs: 0 },
      },
      { create: [keep, release] },
      (pid) => pid !== DEAD,
    );
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.removes).toEqual([]);
    expect(w.waits).toEqual([LOCK_WAIT_MS]);
    expect(w.model.file).toMatchObject(ours);
  });

  it('pending deletes that each clear are not summed: 21 EPERMs, each followed by a live peer holding the lock, then the lock is taken', async () => {
    const eperms = RELEASE_TRIES + 1;
    const w = world(null, {
      create: [
        ...Array.from({ length: eperms }, (): Hook[] => [throwing(errno('EPERM')), retake]).flat(),
        release,
      ],
    });
    await takeLock(LOCK, STALE_MS, w.deps);
    expect(w.model.file).toMatchObject(ours);
    expect(w.removes).toEqual([]);
    expect(w.waits).toHaveLength(2 * eperms);
  });
});
