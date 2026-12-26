// @layer unit. S29 R14 (D19): the stored PoE1 pass a worker prices by, read as an ask (the ninja-poe1 peer's `asked`,
// whose age mark its job.test.ts pins), never through the status read.
import { LeagueIdSchema, type LeagueId } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { basePeers, testModuleContext } from './module-context.testing.ts';
import { poe1PassOf } from './poe1-pass.testing.ts';
import { poe1WorkerPass } from './poe1-run-parts.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const leagueOf = (): LeagueId => LeagueIdSchema.parse('Mercenaries');

/** The age of the pass a worker sees when the stored one is `ageMs` old (null: none stored), and its peer reads. */
const seen = (ageMs: number | null) => {
  const reads: string[] = [];
  const ctx = testModuleContext('stash');
  const nowMs = ctx.clock.nowMs();
  const stored = ageMs === null ? null : poe1PassOf(leagueOf(), nowMs - ageMs);
  const ninjaPoe1 = {
    latest: () => {
      reads.push('latest');
      return stored;
    },
    priors: () => [],
    asked: () => {
      reads.push('asked');
      return stored;
    },
    passAgeMs: () => ageMs,
  };
  const pass = poe1WorkerPass({ ...ctx, peers: { ...basePeers(), ninjaPoe1 } })(leagueOf());
  return [pass === null ? null : nowMs - pass.ts, reads];
};

describe('poe1 worker pass', () => {
  it('a worker reads the pass through the marking reader only, and one over 24 h counts as none', () => {
    expect(seen(30 * MINUTE)).toEqual([30 * MINUTE, ['asked']]);
    expect(seen(DAY - 1)).toEqual([DAY - 1, ['asked']]);
    expect(seen(DAY + 1)).toEqual([null, ['asked']]);
    expect(seen(null)).toEqual([null, ['asked']]);
  });
});
