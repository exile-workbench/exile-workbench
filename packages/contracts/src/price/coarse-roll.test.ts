// @layer unit. S6 R18, S4 R13 (amendments of 25.12.2026): the rolls one whole step takes a fifth of, or more.
import { describe, expect, it } from 'vitest';
import { isCoarseRoll } from './coarse-roll.ts';

describe('isCoarseRoll', () => {
  it('a whole roll of 1 to 5, either sign, is coarse', () => {
    expect([1, 2, 5, -1, -5].map((roll) => isCoarseRoll({ roll, dp: false }))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it('a roll of 6 or more, a roll of 0, a decimal stat and a roll between two whole numbers are not', () => {
    expect([6, 35, -6, 0, 2.5].map((roll) => isCoarseRoll({ roll, dp: false }))).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(isCoarseRoll({ roll: 2, dp: true })).toBe(false);
  });
});
