// @layer unit. S18 R23: every amount converts through the graded check's own rates.
import { describe, expect, it } from 'vitest';
import { toChaos } from './convert.ts';

const RATES = { divine: 400, exalted: 2 } as const;

describe('toChaos', () => {
  it('chaos as is, divine and exalted through the given rates, an unknown currency, a zero amount and a non-finite amount null', () => {
    expect(toChaos(5, 'chaos', RATES)).toBe(5);
    expect(toChaos(1.5, 'Divine', RATES)).toBe(600);
    expect(toChaos(10, 'exalted', RATES)).toBe(20);
    expect(toChaos(3, 'annul', RATES)).toBeNull();
    expect(toChaos(3, null, RATES)).toBeNull();
    expect(toChaos(0, 'chaos', RATES)).toBeNull();
    expect(toChaos(-1, 'chaos', RATES)).toBeNull();
    expect(toChaos(null, 'chaos', RATES)).toBeNull();
    expect(toChaos(Number.NaN, 'chaos', RATES)).toBeNull();
    expect(toChaos(Number.POSITIVE_INFINITY, 'chaos', RATES)).toBeNull();
    expect(toChaos(3, 'exalted', { divine: 400, exalted: 0 })).toBeNull();
  });
});
