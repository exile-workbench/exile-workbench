// @layer unit. S24 R19b, AC13c, AC13d: the same-game restart's decision, its cap, and the restart records the relaunch
// carries (retitleArgs in switch.ts builds them).
import { describe, expect, it } from 'vitest';
import { flagOf } from './choice.ts';
import {
  RETITLE_CAP,
  RETITLE_WINDOW_MS,
  keptArgs,
  recordArg,
  retitleDecision,
  retitleRecords,
} from './retitle.ts';
import { retitleArgs } from './switch.ts';

const PLAIN = 'Path of Exile 2';
const T1 = 'Path of Exile 2 (1.0.0)';
const T2 = 'Path of Exile 2 - Conquerors of Wraeclast';

describe('retitle decision', () => {
  it('restarts for a new title, defers while busy, and does nothing unconfigured, for the user setting, with no window, for the waited title or a recorded one', () => {
    const attached = { title: PLAIN, own: false };
    const decide = (over: Partial<Parameters<typeof retitleDecision>[0]>) =>
      retitleDecision({ attached, seen: T1, records: [], busy: null, ...over });

    expect([
      decide({}),
      decide({ busy: 'the panel is open' }),
      decide({ attached: null }),
      decide({ attached: { title: 'Mine', own: true } }),
      decide({ seen: undefined }),
      decide({ seen: PLAIN }),
      decide({ records: [{ atMs: 5, title: T1 }] }),
    ]).toEqual([
      { kind: 'restart', title: T1, from: PLAIN },
      { kind: 'defer', title: T1, from: PLAIN, busy: 'the panel is open' },
      { kind: 'none' },
      { kind: 'none' },
      { kind: 'none' },
      { kind: 'none' },
      { kind: 'none' },
    ]);
  });

  it('C1: at RETITLE_CAP records of any title the decision is capped until the oldest record ages out', () => {
    const records = [
      { atMs: 1_000, title: T2 },
      { atMs: 9_000, title: 'Path of Exile 2 - Act 1' },
    ];

    expect(RETITLE_CAP).toBe(2);
    expect(
      retitleDecision({ attached: { title: PLAIN, own: false }, seen: T1, records, busy: null }),
    ).toEqual({ kind: 'capped', title: T1, untilMs: 1_000 + RETITLE_WINDOW_MS });
  });
});

describe('retitle records', () => {
  it('round-trip any title, keep --game=<this game> through relaunchArgs, and drop records past the window', () => {
    const args = retitleArgs(['main.js', '--game=poe1', '--x'], 'poe2', {
      atMs: 5_000,
      title: 'say "hi": 100%',
    });

    expect(flagOf(args)).toBe('poe2');
    expect(args.slice(0, 3)).toEqual(['main.js', '--x', '--game=poe2']);
    expect(retitleRecords(args, 5_000 + RETITLE_WINDOW_MS - 1)).toEqual([
      { atMs: 5_000, title: 'say "hi": 100%' },
    ]);
    expect(retitleRecords(args, 5_000 + RETITLE_WINDOW_MS)).toEqual([]);
    expect(keptArgs(args, 5_000 + RETITLE_WINDOW_MS)).toEqual(['main.js', '--x', '--game=poe2']);
    expect(retitleRecords(['--ew-retitled=x:eQ', '--ew-retitled=:eQ'], 2)).toEqual([]);
  });

  it('W5: a record from the future (the clock jumped back) still counts within the window', () => {
    const args = [recordArg(T1, 1_000_000)];

    expect(retitleRecords(args, 1_000_000 - 300_000)).toEqual([{ atMs: 1_000_000, title: T1 }]);
    expect(retitleRecords(args, 1_000_000 - RETITLE_WINDOW_MS)).toEqual([]);
  });
});
