// @layer unit. S13 R22, AC23: the blended key's formula and bounds, on the fixed seed fast-check prints on failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PROPERTY_SEED } from '../testing/arbitraries.ts';
import { blendedKey } from './blend.ts';

describe('blended key', () => {
  it('prior 1.6 with ewma 35 samples 9 is (9 * 20 + 3 * 1.6) / 12 learned, samples 2 blended, no row 1.6 prior, and for any prior, ewma and samples the key lies between the prior and min(ewma, 20) and a negative samples count reads as 0', () => {
    expect(blendedKey(1.6, { ewma: 35, samples: 9 })).toEqual({
      key: (9 * 20 + 3 * 1.6) / 12,
      source: 'learned',
    });
    expect(blendedKey(1.6, { ewma: 35, samples: 2 })).toEqual({
      key: (2 * 20 + 3 * 1.6) / 5,
      source: 'blended',
    });
    expect(blendedKey(1.6, null)).toEqual({ key: 1.6, source: 'prior' });
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 50, noNaN: true }),
        fc.double({ min: 0, max: 500, noNaN: true }),
        fc.integer({ min: -50, max: 500 }),
        (prior, ewma, samples) => {
          const { key } = blendedKey(prior, { ewma, samples });
          const read = Math.min(ewma, 20);
          const eps = 1e-9 * Math.max(1, prior, read);
          expect(key).toBeGreaterThanOrEqual(Math.min(prior, read) - eps);
          expect(key).toBeLessThanOrEqual(Math.max(prior, read) + eps);
          if (samples < 0) {
            expect(blendedKey(prior, { ewma, samples })).toEqual(
              blendedKey(prior, { ewma, samples: 0 }),
            );
          }
        },
      ),
      { seed: PROPERTY_SEED, numRuns: 300 },
    );
  });
});
