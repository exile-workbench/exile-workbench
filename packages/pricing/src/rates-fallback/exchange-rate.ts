// exchangeRateOf (S37 R8): the had-per-wanted rate of one bulk-exchange answer, the median of its MAD-kept listings (each
// its cheapest offer that can fill once); no rate under MIN_EXCHANGE_OFFERS kept listings.
import type { CurrencyId, Trade2ExchangeAnswer } from '@exile-workbench/contracts';
import { madFilter, median } from '../numbers/robust.ts';

/** R8: the fewest kept offers a rate is read from. */
export const MIN_EXCHANGE_OFFERS = 5;

export type ExchangeRate = { readonly rate: number | null; readonly kept: number };

const ascending = (values: readonly number[]): number[] => values.toSorted((a, b) => a - b);

export const exchangeRateOf = (
  answer: Trade2ExchangeAnswer,
  pair: { readonly want: CurrencyId; readonly have: CurrencyId },
): ExchangeRate => {
  // One ask per listing, its cheapest filling offer: a seller listing several offers counts once toward the minimum.
  const asks = Object.values(answer.result).flatMap((entry) => {
    const prices = entry.listing.offers
      .filter(
        ({ item, exchange }) =>
          item.currency === pair.want &&
          exchange.currency === pair.have &&
          item.amount > 0 &&
          exchange.amount > 0 &&
          item.stock >= item.amount,
      )
      .map(({ item, exchange }) => exchange.amount / item.amount);
    // `chaos` is madFilter's value field: here the had currency per one wanted.
    return prices.length > 0 ? [{ id: entry.id, chaos: Math.min(...prices) }] : [];
  });
  const { kept } = madFilter(asks);
  const rate =
    kept.length >= MIN_EXCHANGE_OFFERS ? median(ascending(kept.map((ask) => ask.chaos))) : null;
  return { rate, kept: kept.length };
};
