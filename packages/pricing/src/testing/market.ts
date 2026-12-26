// Test support: listings, rate tables, inputs and search commands built through the real `summarise`,
// `chaosValueOf` and `buildQuery`, and a scripted market answering the walk's commands.
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { summarise, type Summary, type SummaryContext } from '../band/summarise.ts';
import { chaosValueOf } from '../ninja/chaos-value.ts';
import type { RateTable } from '../ninja/types.ts';
import { buildQuery } from '../query/build-query.ts';
import type {
  Answer,
  Command,
  PricingInput,
  Refused,
  RunContext,
  StatFilter,
  Trade2FetchOutcome,
} from '../types.ts';

// trade2 answers at most 100 ids per search (contracts `trade2/search.ts`).
const MAX_SEARCH_IDS = 100;

/** One ask: `account` names the seller, `indexed` is the listing's ISO stamp. */
type Ask = {
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
  readonly indexed?: string;
  readonly account?: string;
};

export const listingOf = (ask: Ask): Trade2Listing => ({
  id: ListingIdSchema.parse(ask.id),
  listing: {
    ...(ask.indexed === undefined ? {} : { indexed: ask.indexed }),
    price: { type: '~price', amount: ask.amount, currency: CurrencyIdSchema.parse(ask.currency) },
    ...(ask.account === undefined ? {} : { account: { name: ask.account } }),
  },
  item: {},
});

/** A held rate table: chaos per unit of each named currency, null for any other. */
export const ratesOf = (rates: Readonly<Record<string, number>>): RateTable => {
  const byCurrency = new Map(Object.entries(rates));
  return {
    rateOf: (currency) => byCurrency.get(currency) ?? null,
    from: { source: 'held', downloadedMs: 0, bodySha256: '0'.repeat(64) },
  };
};

/** A page of asks as listings, each ask's chaos value (null without a rate) and the page's summary. */
export const pricedPage = (
  asks: readonly Ask[],
  ctx: SummaryContext,
): {
  readonly listings: readonly Trade2Listing[];
  readonly chaos: readonly (number | null)[];
  readonly summary: Summary;
} => {
  const listings = asks.map((ask) => listingOf(ask));
  const chaos = listings.map((listing) =>
    listing.listing.price === undefined
      ? null
      : chaosValueOf(listing.listing.price.amount, listing.listing.price.currency, ctx.rates),
  );
  return { listings, chaos, summary: summarise(listings, ctx) };
};

/** `count` stats `<prefix>0`, `<prefix>1`, ... their mins rising by 1 from `min`, or none. */
export const rolledStats = (prefix: string, count: number, min: number | null): StatFilter[] =>
  Array.from({ length: count }, (_, n) => ({
    tradeIds: [`${prefix}${String(n)}`],
    text: `text of ${prefix}${String(n)}`,
    statRef: `+# to ${prefix}${String(n)}`,
    tag: prefix.split('.')[0] ?? '',
    roll: {
      min: min === null ? null : min + n,
      max: null,
      dp: false,
      tradeInvert: false,
      goodness: 0.5,
    },
    option: null,
    sourceTiers: [null],
    hidden: false,
    disabled: false,
  }));

/** A run's context with no poe.ninja and no tier table: run id 32 times `a`, 1 divine 200 chaos, 1 exalted 2, unless `over` says else. */
export const contextOf = (
  over: Pick<RunContext, 'nowMs' | 'ownAccounts'> & Partial<RunContext>,
): RunContext => ({
  rates: ratesOf({ divine: 200, exalted: 2 }),
  ninja: {
    kind: 'missing',
    league: LeagueIdSchema.parse('Standard'),
    reason: 'disabled',
    fill: 'idle',
    fillWaitMs: null,
    storeReason: null,
  },
  rng: () => 'a'.repeat(32),
  tierTable: null,
  storeWritable: true,
  ...over,
});

/** A rare ring on the ladder path, identified, with the given stats. */
export const inputOf = (stats: readonly StatFilter[]): PricingInput => ({
  game: 'poe2',
  league: LeagueIdSchema.parse('Standard'),
  mode: 'ladder',
  fallbackWithoutStats: false,
  item: {
    rarity: 'Rare',
    category: 'Ring',
    itemClass: 'Rings',
    name: null,
    baseType: 'Ruby Ring',
    stackSize: null,
  },
  filters: {
    searchExact: {
      name: null,
      nameTrade: null,
      baseType: null,
      baseTypeTrade: null,
      category: 'Ring',
      disabled: false,
    },
    searchRelaxed: null,
    rarity: 'nonunique',
    itemLevel: null,
    quality: null,
    augmentSockets: null,
    mapTier: null,
    unidentified: { value: false, disabled: false },
    corrupted: { value: false, exact: false },
    mirrored: null,
    fractured: null,
  },
  trade: { collapse: 'api', currency: null, listed: null },
  stats,
  excludeListingIds: [],
  exchange: null,
});

/** The search command of `input` over its active stats; a body the builder refuses is a broken fixture. */
export const searchOf = (
  input: PricingInput,
  activeStats: readonly StatFilter[],
): Extract<Command, { kind: 'search' }> => {
  const built = buildQuery(input, activeStats);
  if (!built.ok) {
    throw new Error(`searchOf: ${built.error.error}`);
  }
  return { kind: 'search', ...built.value };
};

/** One scripted search answer: a total of 0..10000, or a bank refusal. */
type MarketEntry = number | Refused;

/** A script of search answers and the listings its pages come from. */
export type Market = {
  readonly script: readonly MarketEntry[];
  readonly listings: readonly Trade2Listing[];
};

const fetchOutcome = (
  pool: ReadonlyMap<ListingId, Trade2Listing>,
  ids: readonly ListingId[],
): Trade2FetchOutcome => {
  const listings: Trade2Listing[] = [];
  const missing: ListingId[] = [];
  for (const id of ids) {
    const listing = pool.get(id);
    if (listing === undefined) {
      missing.push(id);
    } else {
      listings.push(listing);
    }
  }
  return {
    listings,
    missing,
    unasked: [],
    complete: true,
    error: null,
    warnings: [],
    archived: [],
  };
};

/**
 * Answers the n-th search with the n-th script entry (an empty market past its end): a total answers the first
 * `min(total, 100)` listings' ids under the query id `q<n>` (no id for a total of 0). A fetch answers the requested listings in the requested
 * order, an id not among them `missing`.
 */
export const scriptedMarket = (
  script: Market['script'],
  listings: Market['listings'],
): ((command: Command) => Answer) => {
  const pool = new Map(listings.map((listing) => [listing.id, listing]));
  let searches = 0;
  return (command) => {
    if (command.kind === 'fetch') {
      return { ok: true, value: fetchOutcome(pool, command.ids) };
    }
    searches += 1;
    const entry = script[searches - 1] ?? 0;
    if (typeof entry !== 'number') {
      return { ok: false, error: entry };
    }
    const result = listings.slice(0, Math.min(entry, MAX_SEARCH_IDS)).map((listing) => listing.id);
    // trade2 names no query id for an empty answer (S1 R6).
    const id = entry === 0 ? {} : { id: QueryIdSchema.parse(`q${String(searches)}`) };
    return {
      ok: true,
      value: {
        answer: { ...id, result, total: entry },
        body: command.text,
        archived: null,
        recordId: null,
      },
    };
  };
};
