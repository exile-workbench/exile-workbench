// @layer unit. S4 R9 / AC12: tierWeight's base by best tier, the untiered weights and the depth factor.
import { describe, expect, it } from 'vitest';
import type { StatFilter } from '../types.ts';
import { tierWeight } from './tier-weight.ts';

const statOf = (tradeId: string, sourceTiers: readonly (number | null)[]): StatFilter => ({
  tradeIds: [tradeId],
  text: '+# to maximum Life',
  statRef: '+# to maximum Life',
  tag: 'explicit',
  roll: null,
  option: null,
  sourceTiers,
  hidden: false,
  disabled: false,
});

describe('tierWeight', () => {
  it('the 8 listed cases answer 1, 2.5, 2.5, 2.5, 1.6, 1.4, 1.3, 1', () => {
    const weights = [
      tierWeight(statOf('explicit.stat_1', [null]), null),
      tierWeight(statOf('implicit.stat_1', []), null),
      tierWeight(statOf('explicit.stat_1', [1]), null),
      tierWeight(statOf('explicit.stat_1', [1]), 8),
      tierWeight(statOf('explicit.stat_1', [1]), 2),
      tierWeight(statOf('explicit.stat_1', [5, 2]), 4),
      tierWeight(statOf('explicit.stat_1', [3]), 12),
      tierWeight(statOf('explicit.stat_1', [4]), 2),
    ];

    expect(weights.map(String)).toEqual(['1', '2.5', '2.5', '2.5', '1.6', '1.4', '1.3', '1']);
  });

  it('a tier of 0 or below counts as untiered, a T2 without depth keeps its base, and a tiered implicit takes its tier', () => {
    const weights = [
      tierWeight(statOf('implicit.stat_1', [0, -1, null]), 8),
      tierWeight(statOf('explicit.stat_1', [0]), 8),
      tierWeight(statOf('explicit.stat_1', [2]), null),
      tierWeight(statOf('implicit.stat_1', [4]), null),
    ];

    expect(weights.map(String)).toEqual(['2.5', '1', '1.8', '1']);
  });
});
