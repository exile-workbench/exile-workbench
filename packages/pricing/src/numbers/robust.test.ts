// @layer unit. S4 Task 3 (R26, R27): the interpolated median, the R type 7 quantile and the MAD filter.
import { describe, expect, it } from 'vitest';
import { madFilter, median, quantile, type RobustAsk } from './robust.ts';

const asks = (...values: readonly number[]): RobustAsk[] =>
  values.map((chaos, i) => ({ id: `L${String(i)}`, chaos }));
const ids = (list: readonly RobustAsk[]): string[] => list.map((a) => a.id);

describe('median', () => {
  it('is the middle of an odd list, the mean of the two middles of an even one, and 0 when empty', () => {
    expect(median([1, 4, 9])).toBe(4);
    expect(median([1, 2, 4, 9])).toBe(3);
    expect(String(median([1, 2]))).toBe('1.5');
    expect(median([])).toBe(0);
  });
});

describe('quantile', () => {
  it('interpolates R type 7 in the spec operation order', () => {
    const v = [10, 20, 30, 40, 50];
    expect(quantile(v, 0)).toBe(10);
    expect(quantile(v, 1)).toBe(50);
    expect(quantile(v, 0.5)).toBe(30);
    expect(quantile(v, 0.2)).toBe(18);
    // The weighted form v[lo] * (1 - f) + v[hi] * f answers 0.49599999999999994 and 0.7800000000000001 here.
    expect(String(quantile([0.1, 0.7, 2], 0.33))).toBe('0.496');
    expect(String(quantile([0.3, 1.1, 2.2, 5], 0.2))).toBe('0.78');
  });

  it('a single value answers itself at every p', () => {
    expect(quantile([7], 0.2)).toBe(7);
    expect(quantile([7], 0.6)).toBe(7);
  });

  it('refuses an empty list', () => {
    expect(() => quantile([], 0.5)).toThrow(RangeError);
  });
});

describe('madFilter', () => {
  it('keeps every ask when the MAD is exactly 0, the far one too', () => {
    const page = asks(5, 5, 5, 1000);
    const { kept, rejected } = madFilter(page);
    expect(ids(kept)).toEqual(ids(page));
    expect(rejected).toEqual([]);
  });

  it('drops a bait low and an absurd high, keeping the input order', () => {
    const page = asks(100, 0.01, 10, 11, 12, 9, 10, 11);
    const { kept, rejected } = madFilter(page);
    expect(ids(kept)).toEqual(['L2', 'L3', 'L4', 'L5', 'L6', 'L7']);
    expect(ids(rejected)).toEqual(['L0', 'L1']);
  });

  it('computes rejected by listing id: a kept id never shows as rejected', () => {
    const page = [...asks(10, 11, 12, 9, 10), { id: 'L0', chaos: 500 }];
    const { kept, rejected } = madFilter(page);
    expect(kept.map((a) => a.chaos)).not.toContain(500);
    expect(rejected).toEqual([]);
  });

  it('answers empty lists for no asks', () => {
    expect(madFilter([])).toEqual({ kept: [], rejected: [] });
  });
});
