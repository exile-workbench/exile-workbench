// R29: an ask's age in days from its `listing.indexed` stamp, and whether it is fresh.
import { FRESH_MAX_DAYS } from '../constants.ts';

const DAY_MS = 86_400_000;

// The ISO shapes `Date.parse` reads as UTC or with an explicit offset (`src/Store/ListingAge.cs:20-32`).
// An offset-less date-time is local time there and is never read.
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,7})?)?/;
const ZONE = /(?:Z|[+-]\d{2}:\d{2})$/;

const readable = (stamp: string): boolean =>
  DATE_ONLY.test(stamp) || (DATE_TIME.test(stamp) && ZONE.test(stamp));

/** Days since `indexed`, at least 0, or NaN for an absent or unparseable stamp (`ListingAge.cs:46-50`). */
export const ageInDays = (indexed: string | undefined, nowMs: number): number => {
  if (indexed === undefined || !readable(indexed)) {
    return Number.NaN;
  }
  const at = Date.parse(indexed);
  return Number.isNaN(at) ? Number.NaN : Math.max(0, (nowMs - at) / DAY_MS);
};

/** Fresh iff the age is at most `FRESH_MAX_DAYS`, inclusive. NaN fails the comparison: never fresh. */
export const isFresh = (indexed: string | undefined, nowMs: number): boolean =>
  ageInDays(indexed, nowMs) <= FRESH_MAX_DAYS;

/** What R29's old market warning names, ages in days (null when no kept ask is dated). */
type OldMarket = {
  readonly comparables: number;
  readonly youngestDays: number | null;
  readonly medianDays: number | null;
  /** The cheapest kept stranger ask as its seller listed it. */
  readonly cheapest: { readonly amount: number; readonly currency: string };
};

/**
 * R29 (ADR-0011): a stale page still prices, its old asks are a ceiling. Ages are whole days elapsed. No sale
 * speed is stated: old asks say nothing about how fast an item sells.
 */
export const oldMarketWarning = (market: OldMarket): string => {
  const { comparables, youngestDays, medianDays, cheapest } = market;
  // No kept ask dated: never fresh, so stale, but not proven old either; the line says which.
  const ages =
    youngestDays === null || medianDays === null
      ? `Listing age unknown: none of the ${String(comparables)} similar items has a readable date, so none is proven old`
      : `Old listings: the newest of ${String(comparables)} similar items was listed or repriced ${String(Math.floor(youngestDays))} days ago, the middle one ${String(Math.floor(medianDays))} days ago`;
  return `${ages}. They are still for sale, so expect no more than this. The cheapest asks ${String(cheapest.amount)} ${cheapest.currency}. How fast it sells is not known.`;
};
