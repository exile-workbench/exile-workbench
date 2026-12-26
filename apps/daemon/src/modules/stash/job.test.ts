// @layer unit. S29 R6: the stash-watch job's schedule, its presence policy and its enabled rule.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { stashJobSpec } from './job.ts';
import { StashSettingsSchema } from './settings.ts';

const specOf = (over: Partial<Parameters<typeof stashJobSpec>[0]>) =>
  stashJobSpec({
    enabled: () => true,
    league: () => LeagueIdSchema.parse('Mercenaries'),
    account: () => 'Seller1#0001',
    tick: async () => Promise.resolve('unchanged'),
    ...over,
  });

describe('stash-watch job', () => {
  it('holds R6 values and is disabled with the section off, no PoE1 league or no own account', () => {
    expect(specOf({})).toMatchObject({
      kind: 'in-process',
      name: 'stash-watch-poe1',
      game: 'poe1',
      intervalMs: 600_000,
      ceilingMs: 3_600_000,
      jitter: 0.1,
      standDownMs: 600_000,
      degradedAfterMs: 10_800_000,
      presence: { policy: 'pause-while-other-game', unknown: 'run' },
    });
    expect(specOf({}).enabled()).toBe(true);
    expect(specOf({ enabled: () => false }).enabled()).toBe(false);
    expect(specOf({ league: () => null }).enabled()).toBe(false);
    expect(specOf({ account: () => null }).enabled()).toBe(false);
    expect(StashSettingsSchema.parse({})).toEqual({
      poe1Enabled: false,
      onlyWhilePoe1Runs: false,
    });
  });
});
