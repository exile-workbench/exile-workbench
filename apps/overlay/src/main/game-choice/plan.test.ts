// @layer unit. S24 R21, AC15: the start profile in R21's order (a --game= flag, else the one game running, else the last
// choice), a bad flag refused, and the one plan line for each start.
import { describe, expect, it } from 'vitest';
import type { GameProfile } from '../host-config.ts';
import { flagOf, startPlan } from './choice.ts';
import type { Running } from './detect.ts';

const FLAGS = [null, 'poe1', 'poe2', 'poe3'] as const;
const RUNNING = [
  'poe1',
  'poe2',
  'both',
  'neither',
  'unknown',
] as const satisfies readonly Running[];
const LAST = ['poe1', 'poe2'] as const satisfies readonly GameProfile[];

/** R21 written out: what each row must answer. */
const expected = (flag: string | null, running: Running, last: GameProfile): GameProfile => {
  if (flag === 'poe1' || flag === 'poe2') {
    return flag;
  }
  return running === 'poe1' || running === 'poe2' ? running : last;
};

describe('start plan', () => {
  it('every row of flag by running by last follows R21 order, a bad flag refuses, and each logs the plan line', () => {
    let rows = 0;
    for (const flag of FLAGS) {
      for (const running of RUNNING) {
        for (const last of LAST) {
          rows += 1;
          const plan = startPlan({ flag, running, last });
          if (flag === 'poe3') {
            expect(plan).toEqual({
              ok: false,
              error: '--game=poe3 is not a game this overlay knows: --game=poe1, --game=poe2',
            });
            continue;
          }
          const profile = expected(flag, running, last);
          expect(plan).toEqual({
            ok: true,
            value: {
              profile,
              line: `game-choice: flag=${flag ?? 'none'} running=${running} last=${last} -> ${profile}`,
            },
          });
        }
      }
    }
    expect(rows).toBe(40);
  });

  it('no choice file, no flag and neither, both or unknown running asks under poe1; a flag or one running game never asks', () => {
    const asked = (['neither', 'both', 'unknown'] as const).map((running) =>
      startPlan({ flag: null, running, last: null }),
    );
    const never = [
      startPlan({ flag: 'poe2', running: 'neither', last: null }),
      startPlan({ flag: null, running: 'poe2', last: null }),
    ];

    expect(asked).toEqual(
      ['neither', 'both', 'unknown'].map((running) => ({
        ok: true,
        value: {
          profile: 'poe1',
          ask: true,
          line: `game-choice: flag=none running=${running} last=none -> poe1, asking PoE1 or PoE2 once`,
        },
      })),
    );
    expect(
      never.map((plan) => (plan.ok ? [plan.value.profile, 'ask' in plan.value] : null)),
    ).toEqual([
      ['poe2', false],
      ['poe2', false],
    ]);
  });

  it('the flag is the --game= argument, the last one when repeated, an empty value kept to be refused', () => {
    expect(flagOf(['electron.exe', 'main.js'])).toBeNull();
    expect(flagOf(['electron.exe', '--game=poe2'])).toBe('poe2');
    expect(flagOf(['--game=poe1', 'x', '--game=poe2'])).toBe('poe2');
    expect(flagOf(['--game'])).toBe('');
    expect(startPlan({ flag: '', running: 'neither', last: 'poe1' })).toEqual({
      ok: false,
      error: '--game= is not a game this overlay knows: --game=poe1, --game=poe2',
    });
  });
});
