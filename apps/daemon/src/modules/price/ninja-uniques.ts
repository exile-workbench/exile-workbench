// poe.ninja's stored prices of uniques on a PoE2 price answer (S6 R49, R50): what each unique an unidentified copy can be
// sells for, and the price of an identified unique whose search found no market. Never the item's own price, and in no
// stored run: read off the stored pass at each answer, nothing sent.
import type { LeagueId, PriceAnswer, Result } from '@exile-workbench/contracts';
import { priceAmount } from '@exile-workbench/contracts/number-text';
import { showUniquePrice, type PricingInput } from '@exile-workbench/pricing';
import type { Peers, UniquePrice, UniquePrices } from '../../define-module.ts';
import { withWarningsAfter } from '../../price-warnings.ts';

/** The names the league's stored pass prices, each on the base when it has a line there; empty with no such pass. */
export type UniquesOnBase = (
  league: LeagueId,
  asked: { readonly base: string; readonly names: readonly string[] },
) => ReadonlyMap<string, UniquePrice>;

// The configured league can change while a search runs: another league's price is no answer.
const pricedIn = (
  league: LeagueId,
  read: UniquePrices | undefined,
): ReadonlyMap<string, UniquePrice> =>
  new Map(
    Object.entries(read?.state === 'ready' && read.league === league ? read.prices : {}).flatMap(
      ([name, price]) => (price === null ? [] : [[name, price] as const]),
    ),
  );

/** The ninja module's read as a price answer takes it: one that throws goes to `unread` and prices nothing. */
export const uniquesOnBaseOf =
  (deps: {
    /** Absent = no ninja module. */
    readonly uniquePrices: Peers['uniquePrices'];
    readonly unread: (error: unknown) => void;
  }): UniquesOnBase =>
  (league, { base, names }) => {
    let found = pricedIn(league, undefined);
    try {
      found = pricedIn(league, deps.uniquePrices?.('poe2', names, base));
    } catch (error) {
      deps.unread(error);
    }
    return found;
  };

/** R49: the answer's `candidatePrices`, dearest first; absent when none has a price. */
export const candidatePricesOf = (
  prices: ReadonlyMap<string, UniquePrice>,
): Pick<PriceAnswer, 'candidatePrices'> =>
  prices.size === 0
    ? {}
    : {
        candidatePrices: [...prices]
          .toSorted(([, a], [, b]) => b.divines - a.divines)
          .map(([name, price]) => ({
            name,
            ...showUniquePrice(price),
            ...(price.offBase === true ? { from: true } : {}),
            ...(price.linesVary === true ? { linesVary: true } : {}),
          })),
      };

const listingsText = (listings: number | null): string => {
  if (listings === null) {
    return '';
  }
  return listings === 1 ? ', from 1 listing' : `, from ${String(listings)} listings`;
};

/** The one line of an identified unique nobody lists; none when the answer has a market or the base has no line. */
const unlistedLines = (
  answer: Pick<PriceAnswer, 'status' | 'league'>,
  { item, filters }: Pick<PricingInput, 'item' | 'filters'>,
  uniques: UniquesOnBase,
): readonly string[] => {
  const { rarity, name, baseType: base } = item;
  const isAsked =
    answer.status === 'no-market' && rarity === 'Unique' && !filters.unidentified.value;
  if (!isAsked || name === null || base === null) {
    return [];
  }
  const price = uniques(answer.league, { base, names: [name] }).get(name);
  if (price === undefined || price.offBase === true) {
    return [];
  }
  const { amount, unit } = showUniquePrice(price);
  // poe.ninja has one price for all its copies, whatever their lines: neither this copy's nor the lowest.
  const said = `${priceAmount(amount)} ${unit}${price.linesVary === true ? ' for a copy of any roll' : ''}`;
  return [`poe.ninja prices it at ${said}${listingsText(price.listings)}`];
};

/** R50: the search's answer with that line after its own warnings; a refusal comes back as it came. */
export const withUnlistedUnique = <E>(
  answered: Result<PriceAnswer, E>,
  input: Pick<PricingInput, 'item' | 'filters'>,
  uniques: UniquesOnBase,
): Result<PriceAnswer, E> =>
  answered.ok
    ? withWarningsAfter(answered, unlistedLines(answered.value, input, uniques))
    : answered;
