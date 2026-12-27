// @layer unit. The strict anchor decision, its band and its quorum.
import { ChaosSchema } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { anchorApplies, anchorBelowQuorum, applyAnchor, type RelaxedBand } from './anchor.ts';

const chaosBand = (low: number, high: number) => ({
  low: ChaosSchema.parse(low),
  high: ChaosSchema.parse(high),
});

const okBand = (low: number, high: number): RelaxedBand => ({
  status: 'ok',
  stale: false,
  band: chaosBand(low, high),
});

/** The cheapest ask at `factor` times the low, multiplied in the test. */
const times = (low: number, factor: number): number => low * factor;

describe('anchorApplies', () => {
  it('a cheapest stranger ask of exactly 2x, 1.999x and 2.001x the relaxed low answers true, false, true', () => {
    const relaxed = okBand(1, 3);
    expect(anchorApplies([times(1, 2), 9], relaxed)).toBe(true);
    expect(anchorApplies([9, times(1, 1.999)], relaxed)).toBe(false);
    expect(anchorApplies([times(1, 2.001)], relaxed)).toBe(true);
  });

  it('needs an ok or stale page with a band and at least one stranger ask', () => {
    expect(anchorApplies([], okBand(1, 3))).toBe(false);
    expect(
      anchorApplies([5], { status: 'insufficient_data', stale: false, band: chaosBand(1, 3) }),
    ).toBe(false);
    expect(
      anchorApplies([5], { status: 'insufficient_data', stale: true, band: chaosBand(1, 3) }),
    ).toBe(true);
    expect(anchorApplies([5], { status: 'ok', stale: false, band: null })).toBe(false);
  });
});

describe('applyAnchor', () => {
  it('sets the low to the cheapest ask and keeps the higher high', () => {
    expect(applyAnchor({ low: 1, high: 3 }, [7, 5, 6])).toEqual({ low: 5, high: 5 });
    expect(applyAnchor({ low: 1, high: 30 }, [7, 5, 6])).toEqual({ low: 5, high: 30 });
  });
});

describe('anchorBelowQuorum', () => {
  it('is true at 1 or 2 stranger asks only', () => {
    expect([0, 1, 2, 3, 4].map((n) => anchorBelowQuorum(n))).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('strict anchor', () => {
  it('any relaxed band and any anchor page with a stranger ask keep band_low above half the cheapest stranger ask and an applied anchor sets band_low to that ask', () => {
    const positive = fc.double({ min: 1e-6, max: 1e9, noNaN: true, noDefaultInfinity: true });
    fc.assert(
      fc.property(
        fc.record({ low: positive, spread: positive, stale: fc.boolean() }),
        fc.array(positive, { minLength: 1, maxLength: 20 }),
        ({ low, spread, stale }, asks) => {
          const relaxed: RelaxedBand = stale
            ? { status: 'insufficient_data', stale: true, band: chaosBand(low, low + spread) }
            : okBand(low, low + spread);
          const cheapest = Math.min(...asks);
          const applied = anchorApplies(asks, relaxed);
          const bandLow = applied ? applyAnchor({ low, high: low + spread }, asks).low : low;
          expect(bandLow).toBeGreaterThan(cheapest / 2);
          if (applied) {
            expect(bandLow).toBe(cheapest);
          }
        },
      ),
    );
  });
});
