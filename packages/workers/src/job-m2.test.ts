// @layer unit. The M2 job engine for both kinds (S10 R10, R14, R15, R17): AC15's durable stand-down, AC17's request table and the stop races on a fake clock.
import { describe, expect, it } from 'vitest';
import { fakeClock, flush } from '@exile-workbench/config/testing';
import type { LineFields } from './child-lines.ts';
import type { JobHistoryPort, JobStatePort } from './child-job.ts';
import type { ChildHandle, Spawn } from './child.ts';
import {
  createChildJob,
  createJob,
  type ChildSpec,
  type InProcessSpec,
  type JobKind,
  type M1JobSpec,
  type RunRequest,
} from './job.ts';
import type { PresencePolicy, PresenceState, TickOutcome } from './schedule.ts';

const WALL0 = 1_800_000_000_000;
const HOUR = 3_600_000;
const MIN = 60_000;

type Fake = ReturnType<typeof fakeClock>;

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

const common = {
  game: 'poe2',
  jitter: 0.3,
  standDownMs: HOUR,
  degradedAfterMs: 72 * HOUR,
  enabled: () => true,
} as const;

// A state port over one stored stand-down value: every put is recorded and becomes the stored value.
const memoryState = (
  raw: string | null,
): { readonly port: JobStatePort; readonly puts: string[] } => {
  const puts: string[] = [];
  let stored = raw;
  return {
    puts,
    port: {
      get: () => ({ ok: true, value: stored }),
      put: (_job, _key, value) => {
        puts.push(value);
        stored = value;
      },
    },
  };
};

const inProcess = (o: {
  readonly fake: Fake;
  readonly wall?: number;
  readonly state?: JobStatePort;
  readonly outcome: (signal: AbortSignal) => Promise<TickOutcome>;
  readonly ticks: number[];
  readonly policy?: PresencePolicy;
}) => {
  const spec: M1JobSpec = {
    ...common,
    name: 'ninja-poe2',
    intervalMs: 30_000,
    ceilingMs: 300_000,
    presence: { policy: o.policy ?? 'pause-while-playing', unknown: 'pause' },
    tick: async (signal) => {
      o.ticks.push(o.fake.clock.now());
      return o.outcome(signal);
    },
  };
  const typed: InProcessSpec = { ...spec, kind: 'in-process' };
  return createJob(typed, {
    clock: o.fake.clock,
    wallMs: () => (o.wall ?? WALL0) + o.fake.clock.now(),
    rng: () => 0.5,
    presence: () => 'closed',
    state: o.state ?? memoryState(null).port,
  });
};

// A fake child that ignores its kill and closes only when the test says so.
const spawnCounter = () => {
  let count = 0;
  let kills = 0;
  const closers: ((code: number | null) => void)[] = [];
  const handle: ChildHandle = {
    pid: 1,
    onStdout: () => undefined,
    onStderr: () => undefined,
    onError: () => undefined,
    onClose: (fn) => closers.push(fn),
    kill: () => {
      kills += 1;
    },
  };
  const spawn: Spawn = () => {
    count += 1;
    return handle;
  };
  return {
    spawn,
    count: () => count,
    kills: () => kills,
    close: (code: number) => {
      for (const fn of closers) {
        fn(code);
      }
    },
  };
};

const childJob = (o: {
  readonly fake: Fake;
  readonly wall?: number;
  readonly state?: JobStatePort;
  readonly spawn: Spawn;
  readonly presence?: () => PresenceState;
  readonly spec?: Partial<ChildSpec>;
  readonly log?: { readonly fields: LineFields }[];
  readonly append?: JobHistoryPort['append'];
}) => {
  const at = (fields: LineFields) => o.log?.push({ fields });
  return createChildJob(
    {
      ...common,
      kind: 'child',
      name: 'backup',
      intervalMs: 86_400_000,
      ceilingMs: 86_400_000,
      presence: { policy: 'only-while-closed', unknown: 'pause' },
      command: { exe: 'ew-backup.exe', args: () => [], timeoutMs: HOUR },
      gatedRetryMs: MIN,
      warmUpMs: 2 * MIN,
      ...o.spec,
    },
    {
      clock: o.fake.clock,
      wallMs: () => (o.wall ?? WALL0) + o.fake.clock.now(),
      rng: () => 0.5,
      presence: o.presence ?? (() => 'closed'),
      state: o.state ?? memoryState(null).port,
      history: {
        newest: () => ({ ok: true, value: [] }),
        newestChanged: () => ({ ok: true, value: null }),
        append: o.append ?? (async () => Promise.resolve({ ok: true, value: null })),
      },
      log: { info: at, warn: at, error: at },
      spawn: o.spawn,
      exe: 'B:\\bin\\ew-backup.exe',
    },
  );
};

const standDown = (untilWallMs: number, failures: number): string =>
  `{"untilWallMs":${String(untilWallMs)},"failures":${String(failures)}}`;

describe('job m2', () => {
  it('a stand-down writes its value, restored 10 min later it lasts the remaining 50 min with its failure count and no tick runs in those 50 min for either kind with presence closed, a 5 h value lasts standDownMs and its end writes null', async () => {
    // Three failed ticks at 15000, 45000 and 75000 ms stand the job down from 75000 ms.
    const fake = fakeClock();
    const first = memoryState(null);
    const failing = inProcess({
      fake,
      state: first.port,
      outcome: async () => Promise.resolve('failed'),
      ticks: [],
    });
    failing.start();
    await fake.advance(75_000);
    const until = WALL0 + 75_000 + HOUR;
    expect(first.puts).toEqual([standDown(until, 3)]);
    failing.stop();

    // Restarted 10 min after the stand-down began: 50 min remain on both kinds.
    const restartWall = WALL0 + 75_000 + 10 * MIN;
    const ticks: number[] = [];
    const later = fakeClock();
    const saved = memoryState(first.puts[0] ?? null);
    const restored = inProcess({
      fake: later,
      wall: restartWall,
      state: saved.port,
      outcome: async () => Promise.resolve('changed'),
      ticks,
    });
    const child = spawnCounter();
    const childState = memoryState(first.puts[0] ?? null);
    const restoredChild = childJob({
      fake: later,
      wall: restartWall,
      state: childState.port,
      spawn: child.spawn,
    });
    expect(restored.status()).toMatchObject({
      consecutiveFailures: 3,
      standDownUntilMs: until,
    });
    expect(restoredChild.status().consecutiveFailures).toBe(3);
    restored.start();
    restoredChild.start();
    const kinds: readonly JobKind[] = [restored.kind, restoredChild.kind];
    expect(kinds).toEqual(['in-process', 'child']);
    expect([restored.status().nextTick, restoredChild.status().nextTick]).toEqual([until, until]);
    await later.advance(50 * MIN - 1);
    expect([ticks.length, child.count()]).toEqual([0, 0]);
    await later.advance(1);
    // The wake at the stand-down's end ends it, writes null and ticks in the same step.
    expect(ticks).toEqual([50 * MIN]);
    expect(child.count()).toBe(1);
    expect(saved.puts).toEqual(['null']);
    expect(childState.puts).toEqual(['null']);
    expect(restored.status()).toMatchObject({ consecutiveFailures: 0, standDownUntilMs: null });
    restored.stop();

    // A value 5 h ahead after a clock step holds at most standDownMs.
    const stepped = fakeClock();
    const ahead = memoryState(standDown(WALL0 + 5 * HOUR, 4));
    const held = inProcess({
      fake: stepped,
      state: ahead.port,
      outcome: async () => Promise.resolve('changed'),
      ticks: [],
    });
    expect(held.status().standDownUntilMs).toBe(WALL0 + HOUR);
    held.start();
    await stepped.advance(HOUR);
    expect(ahead.puts).toEqual(['null']);
    held.stop();

    // An unreadable value and a failed read each read as none with one warn.
    const locked: JobStatePort = {
      get: () => ({ ok: false, error: 'locked' }),
      put: () => undefined,
    };
    for (const state of [memoryState('{oops').port, locked]) {
      const log: { readonly fields: LineFields }[] = [];
      const broken = childJob({
        fake: fakeClock(),
        state,
        spawn: spawnCounter().spawn,
        log,
      });
      expect(broken.status().standDownUntilMs).toBeNull();
      expect(log.map((e) => e.fields['code'])).toEqual(['job.state-unreadable']);
    }
  });

  it('request answers running, refused stopping, refused standing-down, refused disabled, refused game-running twice, refused gated twice and started for an ignore job forced while stood down, never waiting for the run', async () => {
    const make = (o: {
      readonly presence?: PresenceState;
      readonly spec?: Partial<ChildSpec>;
      readonly raw?: string;
    }) => {
      const fake = fakeClock();
      const spawn = spawnCounter();
      const job = childJob({
        fake,
        state: memoryState(o.raw ?? null).port,
        spawn: spawn.spawn,
        presence: () => o.presence ?? 'closed',
        ...(o.spec === undefined ? {} : { spec: o.spec }),
      });
      return { job, spawn };
    };
    const busy = make({});
    const started: RunRequest = { kind: 'started' };
    expect(busy.job.request({ force: false })).toEqual(started);
    expect(busy.job.request({ force: false })).toEqual({ kind: 'running' });
    expect(busy.spawn.count()).toBe(1);

    const stopped = make({});
    await stopped.job.stop();
    expect(stopped.job.request({ force: true })).toEqual({ kind: 'refused', why: 'stopping' });

    const stood = make({ raw: standDown(WALL0 + 30 * MIN, 3) });
    expect(stood.job.request({ force: false })).toEqual({
      kind: 'refused',
      why: 'standing-down',
    });
    const off = make({ spec: { enabled: () => false } });
    expect(off.job.request({ force: false })).toEqual({ kind: 'refused', why: 'disabled' });

    const playing = make({ presence: 'running' });
    const unknown = make({ presence: 'unknown' });
    for (const force of [false, true]) {
      expect(playing.job.request({ force })).toEqual({ kind: 'refused', why: 'game-running' });
      expect(unknown.job.request({ force })).toEqual({ kind: 'refused', why: 'gated' });
    }
    expect(playing.spawn.count() + unknown.spawn.count()).toBe(0);

    // An ignore job forced while stood down starts, and the answer comes before its tick ends.
    const fake = fakeClock();
    const ticks: number[] = [];
    const ignore = inProcess({
      fake,
      state: memoryState(standDown(WALL0 + 30 * MIN, 3)).port,
      outcome: async () => new Promise<TickOutcome>(() => undefined),
      ticks,
      policy: 'ignore',
    });
    expect(ignore.request({ force: false })).toEqual({ kind: 'refused', why: 'standing-down' });
    expect(ignore.request({ force: true })).toEqual({ kind: 'started' });
    await fake.advance(0);
    expect(ticks).toEqual([0]);
    expect(ignore.request({ force: true })).toEqual({ kind: 'running' });
    ignore.stop();
  });

  it('races: a stop during a pending row write that then fails settles both stops once the write answers, and two stops on a child that ignores its kill kill once and settle at 3000 ms', async () => {
    const fake = fakeClock();
    const child = spawnCounter();
    const log: { readonly fields: LineFields }[] = [];
    const pending: ((answer: { readonly ok: false; readonly error: string }) => void)[] = [];
    const job = childJob({
      fake,
      spawn: child.spawn,
      log,
      append: async () => new Promise((resolve) => pending.push(resolve)),
    });
    job.start();
    await fake.advance(2 * MIN);
    child.close(2);
    await fake.advance(0);
    const first = flag(job.stop());
    const second = flag(job.stop());
    expect(job.request({ force: true })).toEqual({ kind: 'running' });
    pending.shift()?.({ ok: false, error: 'refused' });
    await fake.advance(0);
    expect([first(), second()]).toEqual([true, true]);
    expect(log.filter((e) => e.fields['code'] === 'job.run-not-recorded')).toHaveLength(1);
    expect(job.status().lastOutcome).toBe('failed');
    expect(job.request({ force: true })).toEqual({ kind: 'refused', why: 'stopping' });
    expect(fake.nextDue()).toBeNull();

    // Stopped before the close: the record side bounds a write that never answers 2000 ms after it.
    const slowFake = fakeClock();
    const slow = spawnCounter();
    const slowLog: { readonly fields: LineFields }[] = [];
    const lingering = childJob({
      fake: slowFake,
      spawn: slow.spawn,
      log: slowLog,
      append: async () => new Promise(() => undefined),
    });
    lingering.start();
    await slowFake.advance(2 * MIN);
    const a = flag(lingering.stop());
    const b = flag(lingering.stop());
    await slowFake.advance(3000 + 1999);
    expect([a(), b()]).toEqual([false, false]);
    await slowFake.advance(1);
    expect([a(), b()]).toEqual([true, true]);
    expect(slow.kills()).toBe(1);
    expect(slowLog.filter((e) => e.fields['code'] === 'job.run-not-recorded')).toHaveLength(1);
    expect(slowFake.nextDue()).toBeNull();
  });

  it('after stop a child runNow yields with no spawn, and a second stop aborts the tick a runNow started between the two stops', async () => {
    const child = spawnCounter();
    const job = childJob({
      fake: fakeClock(),
      spawn: child.spawn,
    });
    await job.stop();
    expect(await job.runNow({ force: true })).toBe('yielded');
    expect(child.count()).toBe(0);

    const signals: AbortSignal[] = [];
    const m1 = inProcess({
      fake: fakeClock(),
      outcome: async (signal) => {
        signals.push(signal);
        return new Promise<TickOutcome>(() => undefined);
      },
      ticks: [],
    });
    m1.stop();
    m1.runNow({ force: true }).catch(() => undefined);
    await flush();
    expect(signals.map((s) => s.aborted)).toEqual([false]);
    m1.stop();
    expect(signals.map((s) => s.aborted)).toEqual([true]);
  });
});
