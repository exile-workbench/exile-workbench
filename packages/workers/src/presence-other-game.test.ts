// @layer unit. S28 R7, AC8: the registry's presence for `pause-while-other-game` by the report's game, and the three older policies unchanged.
import type { Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { InProcessSpec } from './job.ts';
import { createJobRegistry, type JobRegistryDeps } from './registry.ts';
import type { PresencePolicy } from './schedule.ts';

type Report = { readonly running: boolean | null; readonly game?: Game };

const REPORTS = {
  poe2Running: { running: true, game: 'poe2' },
  poe1Running: { running: true, game: 'poe1' },
  poe2Closed: { running: false, game: 'poe2' },
  poe1Closed: { running: false, game: 'poe1' },
  noGame: { running: true },
  noReport: { running: null },
} as const satisfies Readonly<Record<string, Report>>;

type ReportName = keyof typeof REPORTS;

const NAMES: readonly ReportName[] = [
  'poe2Running',
  'poe1Running',
  'poe2Closed',
  'poe1Closed',
  'noGame',
  'noReport',
] as const;

// One in-process job of `game` under `policy`, its report fixed; answers whether a non-forced run ticked.
const ticks = async (o: {
  readonly game: Game;
  readonly policy: PresencePolicy;
  readonly unknown: 'run' | 'pause';
  readonly report: Report;
}): Promise<boolean> => {
  const ran: string[] = [];
  const deps: JobRegistryDeps = {
    clock: { now: () => 0, setTimer: () => () => undefined },
    wallMs: () => 1_800_000_000_000,
    rng: () => 0.5,
    game: () => o.report,
    spawn: () => {
      throw new Error('no child in this test');
    },
    binDir: 'B:\\bin',
    history: {
      newest: () => ({ ok: true, value: [] }),
      newestChanged: () => ({ ok: true, value: null }),
      append: async () => await Promise.resolve({ ok: true, value: { id: 1 } } as const),
    },
    state: { get: () => ({ ok: true, value: null }), put: () => undefined },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  };
  const spec: InProcessSpec = {
    kind: 'in-process',
    name: 'job',
    game: o.game,
    intervalMs: 3_600_000,
    ceilingMs: 10_800_000,
    jitter: 0.1,
    standDownMs: 3_600_000,
    degradedAfterMs: 32_400_000,
    presence: { policy: o.policy, unknown: o.unknown },
    enabled: () => true,
    tick: async () => {
      ran.push('tick');
      return await Promise.resolve('changed' as const);
    },
  };
  const job = createJobRegistry(deps).define('m', spec);
  await job.runNow({ force: false });
  return ran.length === 1;
};

// Ticks per report, in NAMES order.
const ticksPerReport = async (
  o: Omit<Parameters<typeof ticks>[0], 'report'>,
): Promise<readonly boolean[]> =>
  await Promise.all(NAMES.map(async (name) => await ticks({ ...o, report: REPORTS[name] })));

describe('pause-while-other-game', () => {
  it('a poe1 job reads running and does not tick when the report names poe2 running, reads closed and ticks for poe1 running and for poe2 not running, and reads unknown and ticks with unknown run for poe1 not running, a report with no game and no report', async () => {
    const policy = 'pause-while-other-game';
    // unknown run: ticks unless running. unknown pause: ticks only when closed. Together they name the state.
    expect(await ticksPerReport({ game: 'poe1', policy, unknown: 'run' })).toEqual([
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(await ticksPerReport({ game: 'poe1', policy, unknown: 'pause' })).toEqual([
      false,
      true,
      true,
      false,
      false,
      false,
    ]);
    // The rule is symmetric: a poe2 job under the same policy pauses while poe1 runs.
    expect(await ticksPerReport({ game: 'poe2', policy, unknown: 'pause' })).toEqual([
      true,
      false,
      false,
      true,
      false,
      false,
    ]);
  });
});

describe('existing policies', () => {
  it('ignore, pause-while-playing and only-while-closed answer as before for each of the six reports', async () => {
    // Only `running` decides (S10 R4): the report's game is not read.
    expect(await ticksPerReport({ game: 'poe1', policy: 'ignore', unknown: 'pause' })).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    for (const policy of ['pause-while-playing', 'only-while-closed'] as const) {
      expect(await ticksPerReport({ game: 'poe1', policy, unknown: 'pause' })).toEqual([
        false,
        false,
        true,
        true,
        false,
        false,
      ]);
      // A report with no game but running reads running; only no report reads unknown.
      expect(await ticksPerReport({ game: 'poe1', policy, unknown: 'run' })).toEqual([
        false,
        false,
        true,
        true,
        false,
        true,
      ]);
    }
  });
});
