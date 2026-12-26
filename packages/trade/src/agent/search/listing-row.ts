// S34 R16 (S1:219): one fetched trade entry as the agent's listing row, its price in divine at the game's rates.
import type { AgentSearchListing, Rates, Trade2Listing } from '@exile-workbench/contracts';

/** Chaos per unit of the currency, chaos itself 1; null when the rates name none. */
const chaosPer = (currency: string, rates: Rates): number | null => {
  if (currency === 'chaos') {
    return 1;
  }
  if (currency === 'divine') {
    return rates.divine;
  }
  return currency === 'exalted' ? (rates.exalted ?? null) : null;
};

const divineOf = (
  price: { readonly amount: number; readonly currency: string },
  rates: Rates | null,
): number | null => {
  if (price.currency === 'divine') {
    return price.amount;
  }
  const chaos = rates === null ? null : chaosPer(price.currency, rates);
  return chaos === null || rates === null ? null : (price.amount * chaos) / rates.divine;
};

/** S1:219: a `fee` present and not null, or `account.online` truthy by JavaScript's rule; null when no account. */
const onlineOf = (listing: Trade2Listing['listing']): boolean | null => {
  if (listing.fee !== undefined) {
    return true;
  }
  return listing.account === undefined ? null : Boolean(listing.account.online);
};

/** The row the old PoB client reads; `item` is the fetched item verbatim. */
export const listingRow = (entry: Trade2Listing, rates: Rates | null): AgentSearchListing => {
  const { listing } = entry;
  const price =
    listing.price === undefined
      ? null
      : { amount: listing.price.amount, currency: listing.price.currency };
  return {
    id: entry.id,
    price,
    divine: price === null ? null : divineOf(price, rates),
    age: listing.indexed ?? null,
    seller: listing.account?.name ?? null,
    online: onlineOf(listing),
    item: entry.item,
  };
};
