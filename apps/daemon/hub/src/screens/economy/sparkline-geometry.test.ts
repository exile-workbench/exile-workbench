// @layer unit. S15c Task 6 (R31, AC41): the sparkline's runs, area and zero line.
import { describe, expect, it } from 'vitest';
import { sparklineGeometry, type SparklineGeometry } from './sparkline-geometry.ts';

const BOX = { w: 30, h: 20 } as const;
const FLAT: SparklineGeometry = {
  runs: [{ d: 'M0 10 L30 10', area: 'M0 10 L30 10 L30 20 L0 20 Z' }],
  zeroY: null,
} as const;

describe('sparkline geometry', () => {
  it('null 0 null 20 10 null spans index 1 to 4 in two runs and a single known point is an empty box', () => {
    expect(sparklineGeometry([null, 0, null, 20, 10, null], BOX)).toEqual({
      runs: [
        { d: 'M0 20', area: 'M0 20 L0 20 L0 20 Z' },
        { d: 'M20 0 L30 10', area: 'M20 0 L30 10 L30 20 L20 20 Z' },
      ],
      zeroY: null,
    });
    expect(sparklineGeometry([null, 5, null], BOX)).toBeNull();
    expect(sparklineGeometry([], BOX)).toBeNull();
  });

  it('a series crossing zero draws the zero hairline at its height', () => {
    expect(sparklineGeometry([-10, 10], BOX)?.zeroY).toBe(10);
    expect(sparklineGeometry([3, 3], BOX)).toEqual(FLAT);
  });
});
