// One fetched page as a band, a mode, a freshness verdict and tau*.
import {
  ChaosSchema,
  type Chaos,
  type CurrencyId,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import {
  BAND_HIGH_Q,
  BAND_LOW_Q,
  MARKET_ASK_QUANTILE,
  MIN_COMPARABLES,
  PRICE_FIXING_DIVERGENCE,
} from '../constants.ts';
import { chaosValueOf } from '../ninja/chaos-value.ts';
import type { RateTable } from '../ninja/types.ts';
import { madFilter, median, quantile } from '../numbers/robust.ts';
import { ageInDays, isFresh, oldMarketWarning } from './freshness.ts';
import { isMine } from './own-listings.ts';
import { modeOf, type Mode } from './mode.ts';

/** A stranger ask whose price converted to chaos. */
type PricedAsk = {
  readonly id: string;
  readonly listing: Trade2Listing;
  readonly amount: number;
  readonly currency: CurrencyId;
  readonly chaos: Chaos;
};

export type SummaryContext = {
  readonly nowMs: number;
  readonly rates: RateTable | null;
  readonly ownAccounts: readonly string[];
};

export type Summary = {
  /** A stale page keeps its status, band and headline (ADR-0011): it only adds the old market warning. */
  readonly status: 'ok' | 'insufficient_data';
  readonly band: { readonly low: Chaos; readonly high: Chaos } | null;
  readonly mode: Mode | null;
  readonly median: number;
  readonly priceFixing: boolean;
  readonly kept: readonly PricedAsk[];
  readonly rejected: readonly PricedAsk[];
  readonly comparables: number;
  readonly freshCount: number;
  readonly stale: boolean;
  /** The median age of the dated kept asks, null when none is dated. */
  readonly medianAgeDays: number | null;
  readonly outliersRemoved: number;
  /** tau*: information only, never the headline. */
  readonly marketAsks: number | null;
  readonly droppedMine: number;
  readonly warnings: readonly string[];
};

const ascending = (values: readonly number[]): number[] => values.toSorted((a, b) => a - b);

/** UTF-16 code unit order (ordinal), never the locale's. */
const ordinal = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

/** The one warning over the stranger asks no rate converts, currencies in ordinal order. */
const unpricedWarning = (currencies: readonly string[]): string[] => {
  if (currencies.length === 0) {
    return [];
  }
  const counts = new Map<string, number>();
  for (const currency of currencies) {
    counts.set(currency, (counts.get(currency) ?? 0) + 1);
  }
  const byCurrency = [...counts.keys()]
    .sort(ordinal)
    .map((currency) => `${currency} (${String(counts.get(currency))})`);
  return [
    `listings left out because poe.ninja has no rate for their currency: ${String(currencies.length)}, in ${byCurrency.join(', ')}`,
  ];
};

const convert = (
  strangers: readonly Trade2Listing[],
  rates: RateTable | null,
): { readonly priced: PricedAsk[]; readonly unpriced: string[] } => {
  const priced: PricedAsk[] = [];
  const unpriced: string[] = [];
  const counted = new Set<string>();
  for (const listing of strangers) {
    const price = listing.listing.price;
    // yagni: a listing with no price has no currency to name, so it leaves the band unnamed.
    if (price === undefined) {
      continue;
    }
    const chaos = chaosValueOf(price.amount, price.currency, rates);
    if (chaos !== null) {
      priced.push({
        id: listing.id,
        listing,
        amount: price.amount,
        currency: price.currency,
        chaos: ChaosSchema.parse(chaos),
      });
    } else if (!counted.has(listing.id)) {
      counted.add(listing.id);
      unpriced.push(price.currency);
    }
  }
  return { priced, unpriced };
};

/**
 * Summarises one page in the old `Summarise.Of` order (`src/Ladder/Summarise.cs:97-153`): own asks
 * out, conversion, the MAD filter, then band, mode, freshness and tau* over the sorted kept chaos.
 */
export const summarise = (asks: readonly Trade2Listing[], ctx: SummaryContext): Summary => {
  const strangers = asks.filter((listing) => !isMine(listing, ctx.ownAccounts));
  const { priced, unpriced } = convert(strangers, ctx.rates);
  const { kept, rejected } = madFilter(priced);
  const sorted = ascending(kept.map((ask) => ask.chaos));
  const centre = median(sorted);
  const insufficient = kept.length < MIN_COMPARABLES;
  const mode = modeOf(kept);
  const freshCount = kept.filter((ask) => isFresh(ask.listing.listing.indexed, ctx.nowMs)).length;
  const stale = !insufficient && freshCount === 0;
  const band = insufficient
    ? null
    : {
        low: ChaosSchema.parse(quantile(sorted, BAND_LOW_Q)),
        high: ChaosSchema.parse(quantile(sorted, BAND_HIGH_Q)),
      };
  const ages = ascending(
    kept
      .map((ask) => ageInDays(ask.listing.listing.indexed, ctx.nowMs))
      .filter((age) => Number.isFinite(age)),
  );
  const medianAgeDays = ages.length === 0 ? null : median(ages);
  // The first kept ask of the lowest chaos.
  const cheapest = kept.reduce<PricedAsk | null>(
    (low, ask) => (low === null || ask.chaos < low.chaos ? ask : low),
    null,
  );
  const oldMarket =
    stale && cheapest !== null
      ? [
          oldMarketWarning({
            comparables: kept.length,
            youngestDays: ages[0] ?? null,
            medianDays: medianAgeDays,
            cheapest,
          }),
        ]
      : [];
  return {
    status: insufficient ? 'insufficient_data' : 'ok',
    band,
    mode,
    median: centre,
    priceFixing:
      mode !== null &&
      centre > 0 &&
      Math.max(mode.chaos / centre, centre / mode.chaos) > PRICE_FIXING_DIVERGENCE,
    kept,
    rejected,
    comparables: kept.length,
    freshCount,
    stale,
    medianAgeDays,
    outliersRemoved: priced.length - kept.length,
    marketAsks: band === null ? null : quantile(sorted, MARKET_ASK_QUANTILE),
    droppedMine: asks.length - strangers.length,
    warnings: [...unpricedWarning(unpriced), ...oldMarket],
  };
};
