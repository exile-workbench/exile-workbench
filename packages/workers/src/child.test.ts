// @layer unit. The child runner (S10 R6, R8, R11, R14, R25): AC11's game kill, the close waits, the linger and the spawn request on a fake Spawn and a fake clock.
import { describe, expect, it, vi } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createLineReader, type LineFields } from './child-lines.ts';
import {
  runChild,
  type ChildCommand,
  type ChildHandle,
  type ChildRun,
  type Spawn,
} from './child.ts';
import type { Cancel } from './job.ts';
import type { PresencePolicy, PresenceState } from './schedule.ts';

const JOB = 'backup';
const EXE = 'B:\\bin\\ew-backup.exe';
const WALL0 = 1_800_000_000_000;

type FakeTimer = { readonly at: number; readonly seq: number; readonly fn: () => void };

// The pattern of job.test.ts: timers fire in time order only when the test advances the clock.
const fakeClock = () => {
  let now = 0;
  let seq = 0;
  const timers: FakeTimer[] = [];
  const earliest = (): FakeTimer | undefined =>
    timers.reduce<FakeTimer | undefined>(
      (best, t) =>
        best === undefined || t.at < best.at || (t.at === best.at && t.seq < best.seq) ? t : best,
      undefined,
    );
  const setTimer = (ms: number, fn: () => void): Cancel => {
    seq += 1;
    const timer: FakeTimer = { at: now + Math.max(0, ms), seq, fn };
    timers.push(timer);
    return () => {
      const i = timers.indexOf(timer);
      if (i >= 0) {
        timers.splice(i, 1);
      }
    };
  };
  return {
    clock: { now: () => now, setTimer },
    advance: async (ms: number) => {
      const target = now + ms;
      await flush();
      for (let next = earliest(); next !== undefined && next.at <= target; next = earliest()) {
        timers.splice(timers.indexOf(next), 1);
        now = next.at;
        next.fn();
        await flush();
      }
      now = target;
    },
    pending: () => timers.length,
  };
};

type Entry = { readonly level: 'info' | 'warn' | 'error'; readonly fields: LineFields };

type FakeChild = {
  readonly spawn: Spawn;
  readonly requests: () => readonly Parameters<Spawn>[0][];
  readonly kills: () => number;
  readonly out: (chunk: string) => void;
  readonly err: (chunk: string) => void;
  readonly fail: (error: Error) => void;
  readonly close: (code: number | null) => void;
};

const emitter =
  <T>(fns: readonly ((v: T) => void)[]) =>
  (v: T): void => {
    for (const fn of fns) {
      fn(v);
    }
  };

// Flips once the promise settles: the test reads it between clock steps.
const flag = (p: Promise<unknown>): (() => boolean) => {
  let v = false;
  p.then(
    () => {
      v = true;
    },
    () => undefined,
  );
  return () => v;
};

// A child that does nothing until the test speaks for it. `pid` undefined = a spawn that failed.
const fakeChild = (
  o: {
    readonly pid?: number | undefined;
    readonly killThrows?: true;
    readonly closeOnKill?: true;
  } = {},
): FakeChild => {
  const requests: Parameters<Spawn>[0][] = [];
  const on: {
    stdout: ((chunk: string) => void)[];
    stderr: ((chunk: string) => void)[];
    error: ((error: Error) => void)[];
    close: ((code: number | null) => void)[];
  } = { stdout: [], stderr: [], error: [], close: [] };
  let kills = 0;
  const handle: ChildHandle = {
    pid: 'pid' in o ? o.pid : 4242,
    onStdout: (fn) => on.stdout.push(fn),
    onStderr: (fn) => on.stderr.push(fn),
    onError: (fn) => on.error.push(fn),
    onClose: (fn) => on.close.push(fn),
    kill: () => {
      kills += 1;
      if (o.closeOnKill === true) {
        emitter(on.close)(null);
      }
      if (o.killThrows === true) {
        throw new Error('access denied');
      }
    },
  };
  return {
    spawn: (req) => {
      requests.push(req);
      return handle;
    },
    requests: () => requests,
    kills: () => kills,
    out: emitter(on.stdout),
    err: emitter(on.stderr),
    fail: emitter(on.error),
    close: emitter(on.close),
  };
};

const start = (o: {
  readonly child?: FakeChild;
  readonly spawn?: Spawn;
  readonly timeoutMs?: number;
  readonly policy?: PresencePolicy;
  readonly command?: ChildCommand;
}) => {
  const fake = fakeClock();
  const child = o.child ?? fakeChild();
  const entries: Entry[] = [];
  const at =
    (level: Entry['level']) =>
    (fields: LineFields): void => {
      entries.push({ level, fields });
    };
  const log = { info: at('info'), warn: at('warn'), error: at('error') };
  let presence: PresenceState = 'closed';
  let reads = 0;
  const run: ChildRun = runChild({
    spawn: o.spawn ?? child.spawn,
    command: o.command ?? {
      exe: 'ew-backup.exe',
      args: () => ['--game', 'poe2'],
      timeoutMs: o.timeoutMs ?? 3_600_000,
    },
    exe: EXE,
    job: JOB,
    clock: fake.clock,
    presence: () => {
      reads += 1;
      return presence;
    },
    policy: o.policy ?? 'only-while-closed',
    lines: createLineReader({ job: JOB, log }),
    log,
  });
  return {
    run,
    fake,
    child,
    entries,
    settled: flag(run.done),
    isClosed: flag(run.closed),
    setPresence: (p: PresenceState) => {
      presence = p;
    },
    presenceReads: () => reads,
  };
};

const codes = (entries: readonly Entry[], code: string): number =>
  entries.filter((e) => e.fields['code'] === code).length;

describe('child runner', () => {
  it('presence turning running kills the fake child within 5000 ms of fake time with ending killed by game, and unknown leaves it running', async () => {
    const r = start({});
    await r.fake.advance(4999);
    expect(r.presenceReads()).toBe(0);
    await r.fake.advance(1);
    expect(r.presenceReads()).toBe(1);
    r.setPresence('unknown');
    await r.fake.advance(60_000);
    expect(r.child.kills()).toBe(0);
    // Turned running right after a poll: the worst case, the next poll 5,000 ms later kills.
    r.setPresence('running');
    await r.fake.advance(4999);
    expect(r.child.kills()).toBe(0);
    await r.fake.advance(1);
    expect(r.child.kills()).toBe(1);
    r.child.close(1);
    const result = await r.run.done;
    expect(result.ending).toEqual({ kind: 'killed', by: 'game' });
    expect(result.pid).toBe(4242);
    expect(r.isClosed()).toBe(true);
    expect(r.fake.pending()).toBe(0);

    const unknown = start({});
    unknown.setPresence('unknown');
    await unknown.fake.advance(120_000);
    unknown.child.close(0);
    expect((await unknown.run.done).ending).toEqual({ kind: 'exited', code: 0 });
    expect(unknown.child.kills()).toBe(0);

    const ignore = start({ policy: 'pause-while-playing' });
    ignore.setPresence('running');
    await ignore.fake.advance(60_000);
    expect([ignore.presenceReads(), ignore.child.kills()]).toEqual([0, 0]);
  });

  it('a timeout kill waits 10000 ms for close then ends with job.slow-to-end, a shutdown kill waits 3000 ms, and every ending settles once', async () => {
    const timeout = start({ timeoutMs: 1000 });
    await timeout.fake.advance(999);
    expect(timeout.child.kills()).toBe(0);
    await timeout.fake.advance(1);
    expect(timeout.child.kills()).toBe(1);
    await timeout.fake.advance(9999);
    expect(timeout.settled()).toBe(false);
    await timeout.fake.advance(1);
    expect(timeout.settled()).toBe(true);
    expect((await timeout.run.done).ending).toEqual({ kind: 'killed', by: 'timeout' });
    timeout.child.close(1);
    timeout.run.cancel('owner');
    timeout.child.fail(new Error('late'));
    expect((await timeout.run.done).ending).toEqual({ kind: 'killed', by: 'timeout' });
    expect(timeout.child.kills()).toBe(1);
    expect(codes(timeout.entries, 'job.slow-to-end')).toBe(1);

    const shutdown = start({});
    shutdown.run.cancel('shutdown');
    await shutdown.fake.advance(2999);
    expect(shutdown.settled()).toBe(false);
    await shutdown.fake.advance(1);
    expect((await shutdown.run.done).ending).toEqual({ kind: 'killed', by: 'shutdown' });

    // An owner kill in its 10,000 ms wait: the daemon's stop bounds the rest to 3,000 ms, the user's ending stays.
    const owner = start({});
    owner.run.cancel('owner');
    await owner.fake.advance(5000);
    owner.run.cancel('shutdown');
    await owner.fake.advance(2999);
    expect(owner.settled()).toBe(false);
    await owner.fake.advance(1);
    expect((await owner.run.done).ending).toEqual({ kind: 'killed', by: 'owner' });
    expect(owner.child.kills()).toBe(1);

    // A kill that throws is logged and the close wait still runs.
    const stubborn = start({ child: fakeChild({ killThrows: true }) });
    stubborn.run.cancel('owner');
    expect(codes(stubborn.entries, 'job.kill-failed')).toBe(1);
    await stubborn.fake.advance(9999);
    expect(stubborn.settled()).toBe(false);
    stubborn.child.close(1);
    expect((await stubborn.run.done).ending).toEqual({ kind: 'killed', by: 'owner' });

    // A kill whose close arrives inside kill() leaves no wait behind: no false job.slow-to-end, no linger.
    const sync = start({ child: fakeChild({ closeOnKill: true }) });
    sync.run.cancel('owner');
    expect((await sync.run.done).ending).toEqual({ kind: 'killed', by: 'owner' });
    expect(sync.fake.pending()).toBe(0);
    await sync.fake.advance(10_000);
    expect([codes(sync.entries, 'job.slow-to-end'), sync.run.lingering(), sync.isClosed()]).toEqual(
      [0, false, true],
    );

    const exited = start({ timeoutMs: 1000 });
    exited.child.out('progress 1/3\n');
    exited.child.err('oops\n');
    exited.child.close(3);
    exited.child.close(0);
    await exited.fake.advance(20_000);
    exited.run.cancel('owner');
    const result = await exited.run.done;
    expect(result.ending).toEqual({ kind: 'exited', code: 3 });
    expect(result.progress).toEqual({ n: 1, m: 3 });
    expect(result.tail).toBe('oops');
    expect(exited.child.kills()).toBe(0);
    for (const r of [timeout, shutdown, owner, stubborn, sync, exited]) {
      expect(r.fake.pending()).toBe(0);
    }
  });

  it('a child still alive after job.slow-to-end reads lingering until its close and closed resolves then, and a shutdown cancel during the linger waits at most 3000 ms for it', async () => {
    const r = start({ timeoutMs: 1000 });
    expect(r.run.lingering()).toBe(false);
    await r.fake.advance(11_000);
    expect([r.settled(), r.run.lingering(), r.isClosed(), r.fake.pending()]).toEqual([
      true,
      true,
      false,
      0,
    ]);
    r.run.cancel('owner');
    expect(r.fake.pending()).toBe(0);
    await r.fake.advance(60_000);
    expect(r.isClosed()).toBe(false);
    r.child.close(1);
    await r.fake.advance(0);
    expect([r.run.lingering(), r.isClosed()]).toEqual([false, true]);

    const s = start({ timeoutMs: 1000 });
    await s.fake.advance(11_000);
    expect(s.run.lingering()).toBe(true);
    s.run.cancel('shutdown');
    await s.fake.advance(2999);
    expect(s.isClosed()).toBe(false);
    await s.fake.advance(1);
    expect([s.isClosed(), s.fake.pending()]).toEqual([true, 0]);
    // A second shutdown once the bound is spent arms nothing.
    s.run.cancel('shutdown');
    expect(s.fake.pending()).toBe(0);

    // A shutdown asked before the linger bounds `closed` too: at the shutdown kill's wait, or at the cut or uncut owner wait.
    const cases: readonly { readonly ownerFirstMs: number | null; readonly closedAt: number }[] = [
      { ownerFirstMs: null, closedAt: 3000 },
      { ownerFirstMs: 5000, closedAt: 8000 },
      { ownerFirstMs: 8000, closedAt: 10_000 },
    ];
    for (const c of cases) {
      const k = start({});
      if (c.ownerFirstMs !== null) {
        k.run.cancel('owner');
        await k.fake.advance(c.ownerFirstMs);
      }
      k.run.cancel('shutdown');
      await k.fake.advance(c.closedAt - (c.ownerFirstMs ?? 0) - 1);
      expect(k.isClosed()).toBe(false);
      await k.fake.advance(1);
      expect([k.settled(), k.run.lingering(), k.isClosed(), k.fake.pending()]).toEqual([
        true,
        true,
        true,
        0,
      ]);
      k.child.close(1);
      expect(k.run.lingering()).toBe(false);
    }

    const normal = start({});
    normal.child.close(0);
    await normal.fake.advance(0);
    expect([normal.isClosed(), normal.run.lingering()]).toEqual([true, false]);
  });

  it('the spawn request holds the exe, the args as given, windowsHide true, detached false, stdio ignore pipe pipe and no shell, and a spawn error ends spawn-failed with pid null', async () => {
    const args = ['--data-dir', 'C:\\data dir', '--backup-dir', 'D:\\b', '--game', 'poe2'] as const;
    let argReads = 0;
    const r = start({
      command: {
        exe: 'ew-backup.exe',
        args: () => {
          argReads += 1;
          return args;
        },
        timeoutMs: 1000,
      },
    });
    expect(argReads).toBe(1);
    const [req] = r.child.requests();
    expect(r.child.requests()).toHaveLength(1);
    expect(req).toStrictEqual({
      exe: EXE,
      args,
      options: {
        windowsHide: true,
        detached: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
      },
    });
    expect(req?.args).toBe(args);
    expect(r.run.done).toBeInstanceOf(Promise);

    const failed = start({ child: fakeChild({ pid: undefined }) });
    failed.child.fail(new Error('spawn ENOENT'));
    const result = await failed.run.done;
    expect(result.ending).toEqual({ kind: 'spawn-failed', error: 'spawn ENOENT' });
    expect(result.pid).toBeNull();
    await failed.fake.advance(0);
    expect([failed.isClosed(), failed.fake.pending()]).toEqual([true, 0]);

    const thrown = start({
      spawn: () => {
        throw new Error('EINVAL');
      },
    });
    const thrownResult = await thrown.run.done;
    expect(thrownResult.ending).toEqual({ kind: 'spawn-failed', error: 'EINVAL' });
    expect(thrownResult.pid).toBeNull();
    expect(thrown.fake.pending()).toBe(0);
  });

  it('a wall clock stepped back 2 h moves neither the timeout nor the game poll', async () => {
    // The process wall clock (Date) is faked and stepped back: a runner reading it for a wait would fire late or early.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(WALL0);
      const r = start({ timeoutMs: 12_000 });
      vi.setSystemTime(WALL0 - 7_200_000);
      await r.fake.advance(5000);
      expect(r.presenceReads()).toBe(1);
      vi.setSystemTime(WALL0 - 14_400_000);
      await r.fake.advance(5000);
      expect(r.presenceReads()).toBe(2);
      await r.fake.advance(1999);
      expect(r.child.kills()).toBe(0);
      await r.fake.advance(1);
      expect(r.child.kills()).toBe(1);
      r.child.close(1);
      const result = await r.run.done;
      expect(result.ending).toEqual({ kind: 'killed', by: 'timeout' });
      expect(result.startedAtMono).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
