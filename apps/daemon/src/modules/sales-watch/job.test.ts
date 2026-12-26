// @layer module. S12c R19, R21 / AC10, AC14, AC22: the sales-watch spec run through S10's engine on a fake monotonic
// clock with a scripted tick, the rng at 0.5 so no wait carries jitter.
import type { PresenceState, TickOutcome } from '@exile-workbench/workers';
import { createJob } from '@exile-workbench/workers';
import { describe, expect, it } from 'vitest';
import { fakeClock } from '../../job-clock.testing.ts';
import { salesWatchJobSpec } from './job.ts';

const WALL0 = 1_800_000_000_000;
const MONO0 = 10_000_000;
const FIRST_WAKE = 900_000;

const run = (o: {
  readonly outcomes: readonly TickOutcome[];
  readonly enabled?: () => boolean;
  readonly presence?: PresenceState;
}) => {
  const { clock, advance } = fakeClock(MONO0);
  const ticks: number[] = [];
  const outcomes = [...o.outcomes];
  const spec = salesWatchJobSpec({
    enabled: o.enabled ?? (() => true),
    tick: async () => {
      ticks.push(clock.now());
      return Promise.resolve(outcomes.shift() ?? 'changed');
    },
  });
  const job = createJob(spec, {
    clock,
    wallMs: () => WALL0 + clock.now() - MONO0,
    rng: () => 0.5,
    presence: () => o.presence ?? 'unknown',
  });
  job.start();
  return { spec, job, ticks, advance };
};

const gaps = (ticks: readonly number[]): number[] =>
  ticks.slice(1).map((t, i) => t - (ticks[i] ?? 0));

describe('sales-watch job', () => {
  it('the section enabled false or an empty league read disabled and the tick never runs, and presence running or unknown still ticks an enabled job', async () => {
    const section = { enabled: false };
    const league: { value: string | null } = { value: 'Fate of the Vaal' };
    // D-S12cP-10: the module composes enabled as the section's switch and a non-empty league.
    const off = run({ outcomes: [], enabled: () => section.enabled && league.value !== null });
    await off.advance(10 * 3_600_000);
    expect(off.ticks).toEqual([]);
    expect(off.job.status().enabled).toBe(false);
    section.enabled = true;
    league.value = null;
    const noLeague = run({ outcomes: [], enabled: () => section.enabled && league.value !== null });
    await noLeague.advance(10 * 3_600_000);
    expect(noLeague.ticks).toEqual([]);
    for (const presence of ['running', 'unknown'] as const) {
      const on = run({ outcomes: [], presence });
      await on.advance(FIRST_WAKE);
      expect(on.ticks).toHaveLength(1);
      on.job.stop();
    }
  });

  it('the spec reads name sales-watch-poe2, kind in-process, game poe2, interval 1800000, ceiling 7200000, presence ignore with unknown run', () => {
    const { spec, job } = run({ outcomes: [] });
    expect(spec).toMatchObject({
      name: 'sales-watch-poe2',
      kind: 'in-process',
      game: 'poe2',
      intervalMs: 1_800_000,
      ceilingMs: 7_200_000,
      presence: { policy: 'ignore', unknown: 'run' },
    });
    job.stop();
  });

  it('three unchanged ticks wait 3600000, then 7200000, then 7200000', async () => {
    const { ticks, advance, job } = run({ outcomes: ['unchanged', 'unchanged', 'unchanged'] });
    await advance(FIRST_WAKE + 3_600_000 + 7_200_000 + 7_200_000);
    expect(gaps(ticks)).toEqual([3_600_000, 7_200_000, 7_200_000]);
    job.stop();
  });

  it('three failed ticks stand the job down', async () => {
    const { ticks, advance, job } = run({ outcomes: ['failed', 'failed', 'failed'] });
    await advance(FIRST_WAKE + 2 * 1_800_000);
    expect(ticks).toHaveLength(3);
    const status = job.status();
    expect(status.consecutiveFailures).toBe(3);
    expect(status.standDownUntilMs).not.toBeNull();
    await advance(1_800_000);
    expect(ticks).toHaveLength(3);
    job.stop();
  });

  it('the worker row after a tick is S10 row with the tick outcome', async () => {
    const { advance, job } = run({ outcomes: ['changed'] });
    await advance(FIRST_WAKE);
    expect(job.status()).toMatchObject({
      name: 'sales-watch-poe2',
      game: 'poe2',
      enabled: true,
      lastOutcome: 'changed',
      lastTick: WALL0 + FIRST_WAKE,
      nextTick: WALL0 + FIRST_WAKE + 1_800_000,
      consecutiveFailures: 0,
    });
    job.stop();
  });
});
