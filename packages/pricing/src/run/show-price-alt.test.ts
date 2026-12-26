// @layer unit. S21 R6, AC5: showPrice adds the headline in the other unit (alt) and the market strip (market) by R6's rule;
// Q8: no alt below the smallest step shown, 0.1; a price raised to that step says so (priceUnder, S21 R39).
import { ChaosSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { showPrice, showUniquePrice, type ShowPriceRun } from './show-price.ts';

// 1 exalted = 3 chaos, 1 divine = 400 chaos: 40 exalted is 120 chaos, 0.3 divine.
const RATES = { divine: ChaosSchema.parse(400), exalted: ChaosSchema.parse(3) } as const;

const runOf = (
  chaos: number | null,
  market: { readonly marketAsks: number | null; readonly comparables: number },
): ShowPriceRun => ({
  price: chaos === null ? null : { amount: ChaosSchema.parse(chaos), currency: 'chaos' },
  band:
    chaos === null ? null : { low: ChaosSchema.parse(chaos), high: ChaosSchema.parse(chaos * 1.5) },
  info: null,
  rates: RATES,
  marketAsks: market.marketAsks === null ? null : ChaosSchema.parse(market.marketAsks),
  comparables: market.comparables,
  outliersRemoved: 2,
  droppedMine: 1,
});

describe('showPrice alt and market', () => {
  it('alt is divine, the asked unit and absent by the three headline cases with inUnitOf rounding, and market is absent at comparables 0 and in the shown unit otherwise', () => {
    // Asked exalted, 40 exalted (at least 0.1 divine): the other unit is divine.
    const exalted = showPrice(runOf(120, { marketAsks: 150, comparables: 12 }), 'exalted');
    expect(exalted.unit).toBe('exalted');
    expect(exalted.price).toBe(40);
    expect(exalted.alt).toEqual({ amount: 0.3, unit: 'divine' });
    expect(exalted.market).toEqual({ asks: 50, comparables: 12, outliers: 2, own: 1 });

    // Asked chaos above the divine rate: the headline is divine (2.25 rounds to 2.3), the other unit is chaos.
    const divine = showPrice(runOf(900, { marketAsks: null, comparables: 7 }), 'chaos');
    expect(divine.unit).toBe('divine');
    expect(divine.price).toBe(2.3);
    expect(divine.alt).toEqual({ amount: 900, unit: 'chaos' });
    expect(divine.market).toEqual({ asks: null, comparables: 7, outliers: 2, own: 1 });

    // A divine alt keeps one decimal: 370 chaos asked exalted is 123 exalted and 0.925 divine, shown 0.9.
    expect(showPrice(runOf(370, { marketAsks: null, comparables: 3 }), 'exalted').alt).toEqual({
      amount: 0.9,
      unit: 'divine',
    });

    // Q8: a value below 0.1 divine is hidden, never rounded up to the smallest step; 0.1 itself shows.
    const altOfChaos = (chaos: number) =>
      showPrice(runOf(chaos, { marketAsks: null, comparables: 3 }), 'chaos', 'poe1').alt;
    expect([1, 39.9].map(altOfChaos)).toEqual([undefined, undefined]);
    expect(altOfChaos(40)).toEqual({ amount: 0.1, unit: 'divine' });

    // No price: no alt. Comparables 0: no market.
    const none = showPrice(runOf(null, { marketAsks: null, comparables: 0 }), 'exalted');
    expect(Object.hasOwn(none, 'alt')).toBe(false);
    expect(Object.hasOwn(none, 'market')).toBe(false);
    expect(
      Object.hasOwn(
        showPrice(runOf(120, { marketAsks: 150, comparables: 0 }), 'exalted'),
        'market',
      ),
    ).toBe(false);
  });

  it('a price that rounds to nothing is raised to 0.1 and marked priceUnder; one that rounds to 0.1 by itself, or above, is not', () => {
    const under = (chaos: number) => {
      const { price, priceUnder } = showPrice(
        runOf(chaos, { marketAsks: null, comparables: 3 }),
        'chaos',
        'poe1',
      );
      return [price, priceUnder];
    };

    expect([0.01, 0.06, 0.1, 5].map(under)).toEqual([
      [0.1, true],
      [0.1, undefined],
      [0.1, undefined],
      [5, undefined],
    ]);
  });
});

describe('showUniquePrice', () => {
  it('is in divines from 0.1 divine up and in exalted below it, rounded as a price is', () => {
    const shown = (divines: number, exalted: number) => {
      const { amount, unit } = showUniquePrice({ divines, exalted });
      return `${String(amount)} ${unit}`;
    };

    expect([
      shown(12.34, 3938),
      shown(0.1192, 38.04),
      shown(0.1, 31.9),
      shown(0.0999, 31.88),
      shown(0.00336, 1.072),
      shown(0.0001, 0.0319),
      shown(0, 0),
    ]).toEqual([
      '12.3 divine',
      '0.1 divine',
      '0.1 divine',
      '32 exalted',
      '1.1 exalted',
      '0.1 exalted',
      '0 exalted',
    ]);
  });
});
