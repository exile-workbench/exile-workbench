// @layer unit. S13 R6, AC6: properties of the outlier verdict on the fixed seed fast-check prints on failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PROPERTY_SEED } from '../testing/arbitraries.ts';
import { MIN_HISTORY, outlierVerdict } from './outlier.ts';

const ratio = fc.double({ min: 0.01, max: 1000, noNaN: true });

describe('outlier verdict', () => {
  it('a history under 5 ratios or a median at or below 0 never rejects, and a flat history of one value rejects a ratio only past factor 5 either way', () => {
    fc.assert(
      fc.property(fc.array(ratio, { maxLength: MIN_HISTORY - 1 }), ratio, (history, r) => {
        expect(outlierVerdict(history, r).outlier).toBe(false);
      }),
      { seed: PROPERTY_SEED, numRuns: 300 },
    );
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: -100, max: 0, noNaN: true }), { minLength: 3, maxLength: 9 }),
        fc.array(ratio, { maxLength: 2 }),
        ratio,
        (low, high, r) => {
          // More than half the history at or below 0 puts the median at or below 0.
          expect(
            outlierVerdict([...low, ...high.slice(0, Math.max(0, low.length - 1))], r).outlier,
          ).toBe(false);
        },
      ),
      { seed: PROPERTY_SEED, numRuns: 300 },
    );
    fc.assert(
      fc.property(
        fc.double({ min: 0.1, max: 100, noNaN: true }),
        fc.integer({ min: 5, max: 30 }),
        ratio,
        (value, n, r) => {
          const factor = Math.max(r / value, value / r);
          expect(
            outlierVerdict(
              Array.from({ length: n }, () => value),
              r,
            ).outlier,
          ).toBe(factor > 5);
        },
      ),
      { seed: PROPERTY_SEED, numRuns: 300 },
    );
    expect(outlierVerdict([3, 3, 3, 3, 3], 15).outlier).toBe(false);
  });
});
