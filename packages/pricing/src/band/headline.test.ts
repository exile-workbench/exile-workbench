// @layer unit. The headline of a page: PoE2's second cheapest stranger ask, never over the band's low, PoE1's the low.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PROPERTY_SEED } from '../testing/arbitraries.ts';
import { pricedPage } from '../testing/market.ts';
import { headlineAsk } from './headline.ts';

const CTX = { nowMs: 0, rates: null, ownAccounts: ['Me#1'] } as const;

/** A page of chaos asks, those of `mine` the user's own. */
const pageOf = (asks: readonly number[], mine: readonly number[] = []) =>
  pricedPage(
    [...asks, ...mine].map((amount, n) => ({
      id: `l${String(n)}`,
      amount,
      currency: 'chaos',
      account: n < asks.length ? 'Seller#1' : 'Me#1',
    })),
    CTX,
  ).summary;

/** Two asks the MAD filter rejects under seven close ones. */
const CHEAP_TWO = [1, 2, 100, 101, 102, 103, 104, 105, 106] as const;

describe('headlineAsk', () => {
  it.each([
    { name: 'six asks answer the second', asks: [10, 3, 5, 30, 20, 12], mine: [], price: 5 },
    {
      name: "five asks: the band's low is between the first two, so it is the price",
      asks: [10, 20, 30, 40, 50],
      mine: [],
      price: 18,
    },
    { name: 'equal asks answer that ask', asks: [7, 7, 7, 7, 7, 7], mine: [], price: 7 },
    {
      name: 'one lone bait is passed by',
      asks: [1, 100, 101, 102, 103, 104, 105],
      mine: [],
      price: 100,
    },
    { name: 'a cheap ask the filter rejects is an offer', asks: CHEAP_TWO, mine: [], price: 2 },
    {
      name: 'own listings, the cheapest of all, do not count',
      asks: [10, 11, 12, 13, 14, 15],
      mine: [1, 2],
      price: 11,
    },
    { name: 'four asks price nothing', asks: [10, 11, 12, 13], mine: [], price: null },
  ])('$name', ({ asks, mine, price }) => {
    expect(headlineAsk(pageOf(asks, mine), 'second-cheapest')).toBe(price);
  });

  it("PoE1's rule answers the band's low where the filter rejects the cheap asks", () => {
    const page = pageOf(CHEAP_TWO);
    expect(page.rejected.map((ask) => ask.chaos)).toEqual([1, 2]);
    expect([headlineAsk(page, 'band-low'), page.band?.low]).toEqual([101.2, 101.2]);
  });

  it("over any page the price is at most the band's low and one of the strangers' asks or that low, null exactly without a band", () => {
    const asks = fc.array(fc.double({ min: 0.01, max: 1e6, noNaN: true }), { maxLength: 20 });
    fc.assert(
      fc.property(asks, asks, (strangers, mine) => {
        const page = pageOf(strangers, mine);
        const price = headlineAsk(page, 'second-cheapest');
        const low = page.band?.low ?? null;
        expect(price === null).toBe(low === null);
        expect(price ?? 0).toBeLessThanOrEqual(low ?? 0);
        expect([low, ...strangers]).toContain(price);
      }),
      { seed: PROPERTY_SEED },
    );
  });
});
