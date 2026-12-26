// @layer unit. The job abstraction (ADR-0003, S8 R27): AC32 first wake, jitter, back-off, yield, stand-down and presence on a fake clock and rng.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createJob, type Cancel, type JobSpec, type MonotonicClock } from './job.ts';
import { firstWakeMs, jitteredMs, type PresenceState, type TickOutcome } from './schedule.ts';

const JUST_UNDER_ONE = 1 - 2 ** -53;
const WALL0 = 1_800_000_000_000;

type FakeTimer = { readonly at: number; readonly seq: number; readonly fn: () => void };

type Fake = {
  readonly clock: MonotonicClock;
  readonly advance: (ms: number) => Promise<void>;
  readonly pending: () => number;
  readonly nextDue: () => number | null;
};

// A hand-driven monotonic clock: timers fire in time order only when the test advances it.
const fakeClock = (): Fake => {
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
    advance: async (ms) => {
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
    nextDue: () => earliest()?.at ?? null,
  };
};

const baseSpec = (): Omit<JobSpec, 'tick'> => ({
  name: 'ninja-poe2',
  game: 'poe2',
  intervalMs: 30000,
  ceilingMs: 300000,
  jitter: 0.3,
  standDownMs: 3600000,
  degradedAfterMs: 900000,
  presence: { policy: 'ignore', unknown: 'pause' },
  enabled: () => true,
});

// A job whose tick answers the scripted outcomes in order (the last one repeats) and records each start.
const rig = (o: {
  rng: number;
  outcomes: readonly (TickOutcome | 'throw')[];
  presence?: () => PresenceState;
}): { fake: Fake; job: ReturnType<typeof createJob>; at: number[] } => {
  const fake = fakeClock();
  const at: number[] = [];
  const job = createJob(
    {
      ...baseSpec(),
      tick: async () => {
        at.push(fake.clock.now());
        const out = o.outcomes[Math.min(at.length, o.outcomes.length) - 1] ?? 'changed';
        if (out === 'throw') {
          throw new Error('tick bug');
        }
        return Promise.resolve(out);
      },
    },
    {
      clock: fake.clock,
      wallMs: () => WALL0 + fake.clock.now(),
      rng: () => o.rng,
      ...(o.presence === undefined ? {} : { presence: o.presence }),
    },
  );
  return { fake, job, at };
};

const gaps = (at: readonly number[]): number[] => at.slice(1).map((t, i) => t - (at[i] ?? 0));

const run = async (o: Parameters<typeof rig>[0], ms: number): Promise<ReturnType<typeof rig>> => {
  const r = rig(o);
  r.job.start();
  await r.fake.advance(ms);
  return r;
};

describe('job', () => {
  it('first wake in [0, 30000) ms, intervals in [21000, 39000] ms, unchanged doubles toward 300000 ms, a hold or type wait is yielded and keeps the interval, 3 failed ticks stand down 3600000 ms, presence running never pauses an ignore job', async () => {
    // First wake: uniform in [0, 30000), pinned at both rng ends.
    for (const [r, want] of [
      [0, 0],
      [0.5, 15000],
      [JUST_UNDER_ONE, 29999],
    ] as const) {
      const { fake, job } = rig({ rng: r, outcomes: ['changed'] });
      job.start();
      expect(fake.nextDue()).toBe(want);
      expect(job.status().nextTick).toBe(WALL0 + want);
      job.stop();
    }

    // Intervals at base: 30000 ms ±30 %, pinned at both rng ends.
    expect(gaps((await run({ rng: 0, outcomes: ['changed'] }, 100000)).at)).toEqual([
      21000, 21000, 21000, 21000,
    ]);
    expect(gaps((await run({ rng: JUST_UNDER_ONE, outcomes: ['changed'] }, 150000)).at)).toEqual([
      39000, 39000, 39000,
    ]);

    // Unchanged doubles toward the 300000 ms ceiling, at most 390000 ms with the jitter, and changed resets it.
    expect(gaps((await run({ rng: 0.5, outcomes: ['unchanged'] }, 1035000)).at)).toEqual([
      60000, 120000, 240000, 300000, 300000,
    ]);
    const late = gaps((await run({ rng: JUST_UNDER_ONE, outcomes: ['unchanged'] }, 2000000)).at);
    expect(late.slice(0, 5)).toEqual([78000, 156000, 312000, 390000, 390000]);
    expect(Math.max(...late)).toBe(390000);
    expect(
      gaps((await run({ rng: 0.5, outcomes: ['unchanged', 'unchanged', 'changed'] }, 270000)).at),
    ).toEqual([60000, 120000, 30000, 30000]);

    // Yielded (a hold, a type wait) keeps the interval: it neither doubles nor resets it.
    expect(
      gaps(
        (
          await run(
            { rng: 0.5, outcomes: ['unchanged', 'yielded', 'yielded', 'unchanged', 'yielded'] },
            450000,
          )
        ).at,
      ),
    ).toEqual([60000, 60000, 60000, 120000, 120000]);
    expect(gaps((await run({ rng: 0.5, outcomes: ['yielded'] }, 75000)).at)).toEqual([
      30000, 30000,
    ]);

    // 3 failed ticks running stand the job down 3600000 ms, a yielded tick does not break the run.
    const down = await run(
      { rng: 0.5, outcomes: ['failed', 'failed', 'failed', 'changed'] },
      75000,
    );
    expect(down.at).toEqual([15000, 45000, 75000]);
    expect(down.job.status()).toMatchObject({
      lastOutcome: 'failed',
      consecutiveFailures: 3,
      standDownUntilMs: WALL0 + 3675000,
      nextTick: WALL0 + 3675000,
    });
    await down.fake.advance(3599999);
    expect(down.at).toHaveLength(3);
    await down.fake.advance(1);
    expect(down.at).toEqual([15000, 45000, 75000, 3675000]);
    expect(down.job.status()).toMatchObject({
      lastOutcome: 'changed',
      consecutiveFailures: 0,
      standDownUntilMs: null,
    });
    expect(
      gaps(
        (
          await run(
            { rng: 0.5, outcomes: ['failed', 'yielded', 'failed', 'failed', 'changed'] },
            3740000,
          )
        ).at,
      ),
    ).toEqual([30000, 30000, 30000, 3600000, 30000]);
    expect(
      gaps(
        (
          await run(
            { rng: 0.5, outcomes: ['failed', 'failed', 'changed', 'failed', 'failed', 'changed'] },
            165000,
          )
        ).at,
      ),
    ).toEqual([30000, 30000, 30000, 30000, 30000]);

    // Presence running never pauses an ignore job, which never reads presence.
    let reads = 0;
    const playing = await run(
      {
        rng: 0.5,
        outcomes: ['changed'],
        presence: () => {
          reads += 1;
          return 'running';
        },
      },
      285000,
    );
    expect(playing.at).toHaveLength(10);
    expect(reads).toBe(0);
  });

  it('keeps the first wake in [0, interval) and every jittered wait within ±jitter of its base', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        fc.integer({ min: 30000, max: 300000 }),
        (r, baseMs) => {
          const first = firstWakeMs({ intervalMs: 30000, rng: () => r });
          const wait = jitteredMs({ baseMs, jitter: 0.3, rng: () => r });
          expect(first).toBeGreaterThanOrEqual(0);
          expect(first).toBeLessThan(30000);
          expect(Number.isInteger(wait)).toBe(true);
          expect(wait).toBeGreaterThanOrEqual(Math.floor(baseMs * 0.7));
          expect(wait).toBeLessThanOrEqual(Math.ceil(baseMs * 1.3));
        },
      ),
    );
  });

  it('review W3: a spec warning is carried on the status while it answers text; none answers no key', () => {
    const fake = fakeClock();
    const deps = { clock: fake.clock, wallMs: () => WALL0, rng: () => 0.5 };
    const said: { now: string | null } = { now: 'new-league rates refused' };
    const tick = async (): Promise<TickOutcome> => Promise.resolve('unchanged');
    const warned = createJob({ ...baseSpec(), tick, warning: () => said.now }, deps);
    expect(warned.status().warning).toBe('new-league rates refused');
    said.now = null;
    expect('warning' in warned.status()).toBe(false);
    expect('warning' in createJob({ ...baseSpec(), tick }, deps).status()).toBe(false);
  });

  it('a tick that throws counts as failed', async () => {
    const fake = fakeClock();
    let calls = 0;
    const sync = createJob(
      {
        ...baseSpec(),
        tick: () => {
          calls += 1;
          throw new Error('sync tick bug');
        },
      },
      { clock: fake.clock, wallMs: () => WALL0 + fake.clock.now(), rng: () => 0.5 },
    );
    expect(await sync.runNow({ force: false })).toBe('failed');
    expect(await sync.runNow({ force: false })).toBe('failed');
    expect(calls).toBe(2);

    const r = await run({ rng: 0.5, outcomes: ['throw'] }, 75000);
    expect(r.at).toHaveLength(3);
    expect(r.job.status()).toMatchObject({
      lastOutcome: 'failed',
      consecutiveFailures: 3,
      standDownUntilMs: WALL0 + 3675000,
    });
  });

  it('stop cancels the armed timer and aborts the running tick, whose late outcome arms nothing', async () => {
    const fake = fakeClock();
    const ctl: { signal: AbortSignal | null; finish: (o: TickOutcome) => void } = {
      signal: null,
      finish: () => undefined,
    };
    const job = createJob(
      {
        ...baseSpec(),
        tick: async (signal) => {
          ctl.signal = signal;
          const { promise, resolve } = Promise.withResolvers<TickOutcome>();
          ctl.finish = resolve;
          return promise;
        },
      },
      { clock: fake.clock, wallMs: () => WALL0 + fake.clock.now(), rng: () => 0.5 },
    );
    job.start();
    expect(fake.pending()).toBe(1);
    await fake.advance(15000);
    expect(ctl.signal).not.toBeNull();
    job.stop();
    expect(ctl.signal?.aborted).toBe(true);
    ctl.finish('changed');
    await fake.advance(1000000);
    expect(fake.pending()).toBe(0);
    expect(job.status().nextTick).toBeNull();

    const idle = rig({ rng: 0.5, outcomes: ['changed'] });
    idle.job.start();
    idle.job.stop();
    expect(idle.fake.pending()).toBe(0);
    await idle.fake.advance(100000);
    expect(idle.at).toHaveLength(0);
  });

  it('is degraded after 900000 ms with no finished tick', async () => {
    const fake = fakeClock();
    const job = createJob(
      { ...baseSpec(), tick: async () => new Promise<TickOutcome>(() => undefined) },
      { clock: fake.clock, wallMs: () => WALL0 + fake.clock.now(), rng: () => 0 },
    );
    job.start();
    await fake.advance(900000);
    expect(job.status().degraded).toBe(false);
    await fake.advance(1);
    expect(job.status()).toMatchObject({ name: 'ninja-poe2', game: 'poe2', degraded: true });
  });

  it('runNow shares the gate: it joins a running tick, yields while stood down unless forced, and re-arms from its own end', async () => {
    const down = await run(
      { rng: 0.5, outcomes: ['failed', 'failed', 'failed', 'changed'] },
      75000,
    );
    expect(await down.job.runNow({ force: false })).toBe('yielded');
    expect(down.at).toHaveLength(3);
    expect(await down.job.runNow({ force: true })).toBe('changed');
    expect(down.at).toHaveLength(4);
    expect(down.job.status()).toMatchObject({ standDownUntilMs: null, consecutiveFailures: 0 });
    expect(down.fake.nextDue()).toBe(75000 + 30000);
    expect(down.fake.pending()).toBe(1);
  });

  it('a forced runNow that yields during a stand-down keeps its end: only a failed tick starts one', async () => {
    const down = await run(
      { rng: 0.5, outcomes: ['failed', 'failed', 'failed', 'yielded', 'changed'] },
      75000,
    );
    await down.fake.advance(925000);
    expect(await down.job.runNow({ force: true })).toBe('yielded');
    expect(down.at).toEqual([15000, 45000, 75000, 1000000]);
    expect(down.job.status()).toMatchObject({
      lastOutcome: 'yielded',
      consecutiveFailures: 3,
      standDownUntilMs: WALL0 + 75000 + 3600000,
      nextTick: WALL0 + 75000 + 3600000,
    });
    expect(down.fake.nextDue()).toBe(3675000);
    expect(down.fake.pending()).toBe(1);
    await down.fake.advance(2675000);
    expect(down.at).toEqual([15000, 45000, 75000, 1000000, 3675000]);
    expect(down.job.status()).toMatchObject({ standDownUntilMs: null, consecutiveFailures: 0 });
  });
});
