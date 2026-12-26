// @layer unit. S12b R16, AC19: the job's schedule and its enabled rule.
import { describe, expect, it } from 'vitest';
import { outcomeOf } from './tick.ts';
import { enabledOf, marketWatchJobSpec } from './job.ts';
import { missed } from './pass.ts';

describe('market-watch job', () => {
  it('the section off, an empty league or a null account read disabled, a bank refusing background-off answers yielded with no deferral, and presence running or unknown still ticks', () => {
    const on = {
      section: () => true,
      league: () => 'Forbidden Rites',
      account: () => 'Owner#0001',
    };
    expect(enabledOf(on)()).toBe(true);
    expect(enabledOf({ ...on, section: () => false })()).toBe(false);
    expect(enabledOf({ ...on, league: () => '' })()).toBe(false);
    expect(enabledOf({ ...on, league: () => null })()).toBe(false);
    expect(enabledOf({ ...on, account: () => null })()).toBe(false);
    // background-off: the replay send reads miss off, which defers nothing and answers yielded.
    expect(outcomeOf(missed('off', 'background-off'), 'ok')).toBe('yielded');
    const spec = marketWatchJobSpec({
      enabled: () => true,
      tick: async () => Promise.resolve('unchanged'),
    });
    expect(spec).toMatchObject({
      kind: 'in-process',
      name: 'market-watch-poe2',
      game: 'poe2',
      intervalMs: 1_800_000,
      ceilingMs: 21_600_000,
      presence: { policy: 'ignore', unknown: 'run' },
    });
  });
});
