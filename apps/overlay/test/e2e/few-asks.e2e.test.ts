// @layer e2e. S20 R34, AC35: the built overlay, hidden on the fake daemon, draws the longest line of what the sellers of a few similar
// items ask in the quick widget and in the price window at 1080p scaled 100, 150 and 225 %: the line whole, nothing past the card.
// Only the real page shows a cut. The words of two, three and four asks: packages/price-panel/src/few-asks.test.ts, PoE1's own:
// apps/overlay/src/poe1-adapter/currency-titles.test.ts.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { shootCards, type CardShot } from './card-shots.ts';
import { okResponse, overlayPerTest } from './scenario-support.ts';

const NAMES = {
  divine: 'Divine Orb',
  exalted: 'Exalted Orb',
  long: 'Greater Orb of Transmutation',
} as const;

type Ask = { readonly amount: number; readonly currency: string; readonly name: string };
const ask = (amount: number, currency: keyof typeof NAMES): Ask => ({
  ...{ amount, currency },
  name: NAMES[currency],
});

const fewOf = (fewAsks: readonly Ask[], more: object = {}): object => ({
  ...okResponse(),
  ...{ status: 'insufficient_data', price: null, divine: null, basis: null, band: null },
  comparables: fewAsks.length,
  marketAsks: undefined,
  warnings: [`too few similar items: ${String(fewAsks.length)} for sale, a price needs at least 5`],
  shown: {
    ...{ unit: 'exalted', price: null, band: null, info: null },
    market: { asks: null, comparables: fewAsks.length, outliers: 0, own: 0 },
  },
  fewAsks,
  ...more,
});

const CARDS: readonly CardShot[] = [
  {
    name: 'long',
    body: fewOf(
      [
        ask(123_456.78, 'exalted'),
        ask(98_765.43, 'long'),
        ask(1234.5, 'divine'),
        ask(12_345.67, 'divine'),
      ],
      { cached: true, ageMinutes: 5, spend: { searches: 0, fetches: 0 } },
    ),
    buttons: 0,
    shows: 'Greater Orb of Transmutation, 1234.5 and 12345.67 divine',
  },
] as const;

describe('what the sellers of a few similar items ask, every window hidden', () => {
  const start = overlayPerTest();

  it(
    'four long asks stand whole in the quick widget and in the price window at each scale',
    async (test) => {
      const { shots, cut } = await shootCards(test, start, { prefix: 'few-asks', cards: CARDS });

      expect(shots).toBe(5 * CARDS.length);
      expect(cut).toEqual([]);
    },
    loadScaledMs(240_000),
  );
});
