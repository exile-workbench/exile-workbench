// @layer unit. The durability decision (S9 R39, AC59): the true arm's numbers against S5's 60 ms putDurable bound, S2's 250 ms race and S5's 50 ms batch budget.
import { describe, expect, it } from 'vitest';
import { decide, percentile, type DurabilityNumbers } from './decide.ts';

const AT_BOUNDS = { putP99: 60, putMax: 250, batchP99: 50 } as const satisfies DurabilityNumbers;

describe('durability decision', () => {
  it('true-arm putDurable p99 60 ms, max 250 ms and batch p99 50 ms answer 0 and any one of them 1 ms higher answers 1', () => {
    expect(decide(AT_BOUNDS)).toBe(0);
    expect(decide({ ...AT_BOUNDS, putP99: 61 })).toBe(1);
    expect(decide({ ...AT_BOUNDS, putMax: 251 })).toBe(1);
    expect(decide({ ...AT_BOUNDS, batchP99: 51 })).toBe(1);
  });

  it('a number that is not finite answers 1', () => {
    expect(decide({ ...AT_BOUNDS, putP99: Number.NaN })).toBe(1);
    expect(decide({ ...AT_BOUNDS, batchP99: Number.POSITIVE_INFINITY })).toBe(1);
  });

  it('percentile is the nearest rank of the sorted samples and NaN for none', () => {
    const samples = Array.from({ length: 100 }, (_, i) => 100 - i);

    expect(percentile(samples, 50)).toBe(50);
    expect(percentile(samples, 99)).toBe(99);
    expect(percentile(samples, 100)).toBe(100);
    expect(percentile([7], 99)).toBe(7);
    expect(percentile([], 99)).toBeNaN();
  });
});
