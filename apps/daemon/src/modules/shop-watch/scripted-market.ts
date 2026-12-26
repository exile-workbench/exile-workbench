// The scripted trade2 market of ADR-0008 (test-only, S12a constraints): a fake ownShopSearch and fetch over a listing
// list, pages by price sort and inclusive `min` cursor, scripted refusals and null fetch entries, every call counted.
// It holds no network import (AC36).
import {
  CurrencyIdSchema,
  ListingIdSchema,
  QueryIdSchema,
  type ListingId,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import type {
  ClientError,
  ClientResult,
  OwnShopSearchInput,
  Trade2Client,
  Trade2FetchOutcome,
} from '@exile-workbench/trade';

const PAGE_IDS = 100;
/** The market's exchange rates: an `after` page compares asks across currencies, as GGG does. */
const RATES: Readonly<Record<string, number>> = { exalted: 1, divine: 100, chaos: 0.1 } as const;

export type MarketListing = {
  readonly id: string;
  readonly account: string;
  readonly currency: string;
  readonly amount: number | null;
};

type FetchInput = Parameters<Trade2Client['fetch']>[0];

export type MarketScript = {
  readonly listings: readonly MarketListing[];
  /** The answer to the n-th search call (1-based), when it is not the market's page. */
  readonly searchError?: (n: number) => ClientError | null;
  /** The error of the n-th fetch call (1-based): its ids are unasked. */
  readonly fetchError?: (n: number) => ClientError | null;
  /** Ids a fetch answers null for: gone between search and fetch. */
  readonly nullIds?: ReadonlySet<string>;
};

export type ScriptedMarket = Pick<Trade2Client, 'ownShopSearch' | 'fetch'> & {
  readonly searches: OwnShopSearchInput[];
  readonly fetches: FetchInput[];
};

const valueOf = (l: MarketListing): number =>
  l.amount === null ? Number.POSITIVE_INFINITY : l.amount * (RATES[l.currency] ?? 1);

const listingOf = (l: MarketListing): Trade2Listing => ({
  id: ListingIdSchema.parse(l.id),
  listing: {
    indexed: '2026-10-31T06:00:00Z',
    account: { name: l.account },
    ...(l.amount === null
      ? {}
      : {
          price: { type: '~price', amount: l.amount, currency: CurrencyIdSchema.parse(l.currency) },
        }),
  },
  item: { name: `Item ${l.id}` },
});

// Unpriced listings (Infinity) sort last, ties by id: one total order, so a repeated page answers the same ids.
const byValueThenId = (a: MarketListing, b: MarketListing): number => {
  const [va, vb] = [valueOf(a), valueOf(b)];
  if (va !== vb) {
    return va < vb ? -1 : 1;
  }
  return a.id < b.id ? -1 : 1;
};

/** The listings a page answers: sorted by value, then id, the `after` cursor inclusive. */
const pageOf = (
  listings: readonly MarketListing[],
  input: OwnShopSearchInput,
): readonly MarketListing[] => {
  const { page } = input;
  const byValue = listings.toSorted(byValueThenId);
  if (page.kind === 'tail') {
    return byValue.toReversed();
  }
  if (page.kind === 'after') {
    const min = page.amount * (RATES[page.currency] ?? 1);
    return byValue.filter((l) => valueOf(l) >= min);
  }
  return byValue;
};

const unaskedOutcome = (ids: readonly ListingId[], error: ClientError): Trade2FetchOutcome => ({
  listings: [],
  missing: [],
  unasked: ids,
  complete: false,
  error,
  warnings: [],
  archived: [],
});

/** Every id answered in order: a listing, or missing when unknown or scripted null. */
const answeredOutcome = (
  ids: readonly ListingId[],
  byId: ReadonlyMap<string, MarketListing>,
  nullIds: ReadonlySet<string>,
): Trade2FetchOutcome => {
  const found = ids.flatMap((id) => {
    const listed = byId.get(id);
    return listed === undefined || nullIds.has(id) ? [] : [listingOf(listed)];
  });
  const answered = new Set(found.map((l) => l.id));
  return {
    listings: found,
    missing: ids.filter((id) => !answered.has(id)),
    unasked: [],
    complete: true,
    error: null,
    warnings: [],
    archived: found.map((_, index) => ({ ref: null, index })),
  };
};

const searcher =
  (script: MarketScript, searches: OwnShopSearchInput[]): Trade2Client['ownShopSearch'] =>
  async (input) => {
    searches.push(input);
    const n = searches.length;
    const error = script.searchError?.(n) ?? null;
    if (error !== null) {
      return Promise.resolve({ ok: false, error, archived: null });
    }
    const mine = script.listings.filter((l) => l.account === input.account);
    const ids = pageOf(mine, input)
      .slice(0, PAGE_IDS)
      .map((l) => ListingIdSchema.parse(l.id));
    const answer = { id: QueryIdSchema.parse(`q${String(n)}`), result: ids, total: mine.length };
    return Promise.resolve({
      ok: true,
      value: { answer, body: '{}', archived: null, recordId: `search-${String(n)}` },
      archived: null,
    });
  };

const fetcher =
  (script: MarketScript, fetches: FetchInput[]): Trade2Client['fetch'] =>
  async (input): Promise<ClientResult<Trade2FetchOutcome>> => {
    fetches.push(input);
    const ids = input.ids.map((id) => ListingIdSchema.parse(id));
    const error = script.fetchError?.(fetches.length) ?? null;
    const byId = new Map(script.listings.map((l) => [l.id, l]));
    const value =
      error === null
        ? answeredOutcome(ids, byId, script.nullIds ?? new Set())
        : unaskedOutcome(ids, error);
    return Promise.resolve({ ok: true, value, archived: null });
  };

export const createScriptedMarket = (script: MarketScript): ScriptedMarket => {
  const searches: OwnShopSearchInput[] = [];
  const fetches: FetchInput[] = [];
  return {
    ownShopSearch: searcher(script, searches),
    fetch: fetcher(script, fetches),
    searches,
    fetches,
  };
};

/** `n` listings of `account`, ids `p0001`..., amounts 1..n exalted (distinct prices) unless `amount` names one. */
export const shopOf = (
  n: number,
  opts: { readonly account: string; readonly amount?: number; readonly prefix?: string },
): MarketListing[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${opts.prefix ?? 'p'}${String(i + 1).padStart(4, '0')}`,
    account: opts.account,
    currency: 'exalted',
    amount: opts.amount ?? i + 1,
  }));
