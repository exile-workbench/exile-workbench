// @layer e2e. The built PoE2 overlay, hidden on the fake daemon, draws a price in the largest unit it reaches with
// the smaller ones in brackets, in the quick widget and in the price window at 1080p scaled 100, 150 and 225 %: every amount
// whole, nothing past the card, the ask for somebody who can wait and eight identical asks among them. Only the real page
// shows a cut; the words of each price: packages/price-panel/src/price-units.test.ts.
import { loadScaledMs } from '@exile-workbench/config/testing';
import type { ShownUnit } from '@exile-workbench/contracts';
import { shownAmount } from '@exile-workbench/contracts/shown-amount';
import { describe, expect, it } from 'vitest';
import { shootCards, type CardShot } from './card-shots.ts';
import { okResponse, overlayPerTest } from './scenario-support.ts';

/** 1 divine = 40 chaos = 1200 exalted. */
const RATES = { divine: 40, exalted: 1 / 30 } as const;

/**
 * An answer of `chaos`, its band from `low` up to `high`, as the daemon sends it for an ask in exalted: its shown block
 * stays in one unit.
 */
const priced = (
  chaos: number,
  { low = chaos, high }: { readonly low?: number; readonly high: number },
  more: object = {},
): object => {
  const unit: ShownUnit = chaos >= RATES.divine ? 'divine' : 'exalted';
  const shown = (amount: number): number => shownAmount(unit, amount / RATES[unit]);
  return {
    ...okResponse(),
    basis: 'band',
    price: { amount: chaos, currency: 'chaos' },
    divine: chaos / RATES.divine,
    rates: RATES,
    band: { low, high },
    marketAsks: high,
    shown: {
      ...{ unit, price: shown(chaos), info: null },
      band: { low: shown(low), high: shown(high) },
      market: { asks: shown(high), comparables: 20, outliers: 2, own: 0 },
    },
    ...more,
  };
};

const EXCHANGE = {
  marketAsks: undefined,
  ...{ basis: 'exchange', band: null, comparables: 0, queryId: null, rung: null },
  spend: { searches: 0, fetches: 0 },
} as const;

/** Eight copies asked for far more than the similar items: no price, the asks beside the items' band. */
const COPIES = priced(
  1,
  { high: 1 },
  {
    ...{ status: 'insufficient_data', price: null, divine: null, basis: null, band: null },
    warnings: [
      'other players list 8 with every modifier of yours, but ask at least twice what similar items cost',
    ],
    shown: {
      ...{ unit: 'divine', price: null, band: null },
      info: {
        ...{ low: 0.7, high: 12, unit: 'chaos' },
        reason:
          'other players list 8 with every modifier of yours, but ask at least twice what similar items cost',
        asks: [2.4, 2.4, 2.5, 3, 3.8, 5, 12.5, 1234.5],
      },
      market: { asks: 4, comparables: 20, outliers: 2, own: 0 },
    },
  },
);

const CARDS: readonly CardShot[] = [
  {
    name: 'stack',
    body: priced(
      1.5,
      { high: 1.5 },
      {
        ...EXCHANGE,
        stack: { size: 40, total: 60 },
        shown: {
          ...{
            unit: 'exalted',
            price: shownAmount('exalted', 1.5 / RATES.exalted),
            band: null,
            info: null,
          },
          stack: { size: 40, total: shownAmount('exalted', 60 / RATES.exalted) },
        },
      },
    ),
    buttons: 0,
    shows: 'stack of 40',
  },
  {
    name: 'long',
    body: priced(49_381, { high: 98_762 }, { partial: true, warnings: ['priced without 1 line'] }),
    buttons: 0,
    shows: 'at least 1234.5 divine (49400 chaos, 1480000 exalted)',
  },
  {
    name: 'wait',
    body: priced(49_381, { low: 98_762, high: 197_524 }),
    buttons: 0,
    shows: '2469.1 divine if you can wait, up to 4938.1',
  },
  { name: 'copies', body: COPIES, buttons: 0, shows: '8 identical listings:' },
] as const;

describe('a price in the unit it reaches, every window hidden', () => {
  const start = overlayPerTest();

  it(
    'a stacked and the longest price, a partial one, one with an ask to wait for and eight identical asks stand whole in both windows at each scale',
    async (test) => {
      const { shots, cut } = await shootCards(test, start, { prefix: 'units', cards: CARDS });

      expect(shots).toBe(5 * CARDS.length);
      expect(cut).toEqual([]);
    },
    loadScaledMs(240_000),
  );
});
