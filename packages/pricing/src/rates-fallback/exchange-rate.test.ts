// @layer unit. S37 AC4 (R8): the median of MAD-kept offers that can fill once, none under 5 kept offers.
import {
  CurrencyIdSchema,
  Trade2ExchangeAnswerSchema,
  type Trade2ExchangeAnswer,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { exchangeRateOf } from './exchange-rate.ts';

const PAIR = {
  want: CurrencyIdSchema.parse('divine'),
  have: CurrencyIdSchema.parse('exalted'),
} as const;

type Offer = { readonly pay: number; readonly get?: number; readonly stock?: number };

/** One entry per offer: `pay` exalted for `get` (default 1) divine out of `stock` (default 10). */
const answerOf = (offers: readonly Offer[]): Trade2ExchangeAnswer =>
  Trade2ExchangeAnswerSchema.parse({
    id: 'Q1',
    result: Object.fromEntries(
      offers.map((offer, i) => [
        `e${String(i)}`,
        {
          id: `e${String(i)}`,
          item: null,
          listing: {
            offers: [
              {
                exchange: { currency: 'exalted', amount: offer.pay },
                item: {
                  currency: 'divine',
                  amount: offer.get ?? 1,
                  stock: offer.stock ?? 10,
                  id: `i${String(i)}`,
                },
              },
            ],
          },
        },
      ]),
    ),
  });

describe('exchangeRateOf (S37 R8)', () => {
  it('reads no rate from 4 kept offers (AC4)', () => {
    expect(
      exchangeRateOf(answerOf([{ pay: 300 }, { pay: 310 }, { pay: 305 }, { pay: 295 }]), PAIR),
    ).toEqual({ rate: null, kept: 4 });
  });

  it('leaves a bait offer out before the filter, rejects a 50x offer and takes the median (AC4)', () => {
    const offers = [
      { pay: 300 },
      { pay: 310 },
      { pay: 305 },
      { pay: 295 },
      { pay: 302 },
      { pay: 1, stock: 0 },
      { pay: 15000 },
    ];
    expect(exchangeRateOf(answerOf(offers), PAIR)).toEqual({ rate: 302, kept: 5 });
  });

  it('reads an offer per unit wanted: 600 exalted for 2 divine is 300', () => {
    const offers = [300, 300, 300, 300].map((pay) => ({ pay }));
    expect(exchangeRateOf(answerOf([...offers, { pay: 600, get: 2 }]), PAIR)).toEqual({
      rate: 300,
      kept: 5,
    });
  });

  it('never reads an offer in another pair', () => {
    const swapped = { want: PAIR.have, have: PAIR.want };
    const offers = [300, 301, 302, 303, 304].map((pay) => ({ pay }));
    expect(exchangeRateOf(answerOf(offers), swapped)).toEqual({ rate: null, kept: 0 });
  });

  it('counts one offer per listing, its cheapest filling one, so one seller cannot reach the minimum alone (review)', () => {
    const several = (pays: readonly number[]): Trade2ExchangeAnswer =>
      Trade2ExchangeAnswerSchema.parse({
        id: 'Q1',
        result: {
          s1: {
            id: 's1',
            item: null,
            listing: {
              offers: pays.map((pay, i) => ({
                exchange: { currency: 'exalted', amount: pay },
                item: { currency: 'divine', amount: 1, stock: 10, id: `i${String(i)}` },
              })),
            },
          },
        },
      });
    expect(exchangeRateOf(several([300, 310, 305, 295, 302]), PAIR)).toEqual({
      rate: null,
      kept: 1,
    });
  });
});
