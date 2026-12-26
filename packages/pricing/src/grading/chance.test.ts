// @layer unit. S18 R33: the score of the shuffles beside the real one.
import { describe, expect, it } from 'vitest';
import { chanceOf } from './chance.ts';

describe('chanceOf', () => {
  it('a shuffle that reaches the real score but for float noise counts as reaching it, a lower one does not', () => {
    const rule = { runs: 4, seed: 1, maxShare: 0.05 } as const;
    // 0.1 + 0.2 is a hair over 0.3.
    expect(chanceOf(0.1 + 0.2, () => 0.3, rule).shuffledAtLeast).toBe(1);
    expect(chanceOf(0.3, () => 0.299, rule).shuffledAtLeast).toBe(0);
  });
});
