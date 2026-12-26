// The shop walk (S12a R9-R12, R33): the own-shop search pages by the inclusive price cursor of each page's boundary
// listing, then one tail page, every wait on the injected clock and the tick's signal.
import type { ListingId, QueryId, Trade2Listing } from '@exile-workbench/contracts';
import type {
  ClientError,
  OwnShopPage,
  Trade2Client,
  Trade2FetchOutcome,
  Trade2SearchResult,
} from '@exile-workbench/trade';

/** The bank origin and job name of the PoE2 job (R2), and of a call that names no origin. */
export const SHOP_ORIGIN = 'shop-watch-poe2';
/** trade2 answers at most 100 ids per search page (`packages/contracts/src/trade2/search.ts:11`). */
const PAGE_IDS = 100;
/** R9: at most 6 first or after pages a walk. */
const MAX_PAGES = 6;
/** R9: the boundary fetch asks the page's last 10 ids; S3 R13 sends a fetch in chunks of 10. */
const CHUNK_IDS = 10;
/** R11: one refusal wait, at most 30 s. */
const MAX_REFUSAL_WAIT_MS = 30_000;

/** R9, R11's stop texts, word for word, and the walk's own for a stop signal. */
export const STOPS = {
  noNewIds: 'a page returned no new ids',
  pageCap: 'the page cap was reached',
  unpriced: 'the boundary page could not be priced',
  budget: 'the budget refused a page',
  rateLimited: 'the trade site rate-limited a page',
  aborted: 'the walk was stopped',
} as const;

export type WalkDeps = {
  readonly trade2: Pick<Trade2Client, 'ownShopSearch' | 'fetch'>;
  /** S28 R3: the job's origin, absent = PoE2's. */
  readonly origin?: string;
  /** The daemon clock's sleep: resolves after `ms` of monotonic time, rejects once the signal aborts (R33). */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
};

export type WalkInput = {
  readonly league: string;
  readonly account: string;
  readonly signal: AbortSignal;
};

export type WalkResult =
  | { readonly kind: 'refused'; readonly error: ClientError }
  | {
      readonly kind: 'walked';
      readonly ids: readonly ListingId[];
      readonly total: number | null;
      readonly firstQueryId: QueryId | null;
      readonly firstRecordId: string | null;
      readonly searches: number;
      readonly fetches: number;
      readonly pages: number;
      readonly stopped: string | null;
      readonly boundary: readonly Trade2Listing[];
      readonly fetchRefused: boolean;
    };

/** S3 R13: a fetch goes out in chunks of 10 ids, an unasked chunk was never sent. */
export const chunksSent = (asked: number, unasked: number): number =>
  Math.ceil(asked / CHUNK_IDS) - Math.ceil(unasked / CHUNK_IDS);

const failedStop = (error: Exclude<ClientError, { kind: 'refused' }>): string =>
  error.kind === 'trade-error' ? `a page failed: ${error.class}` : `a page failed: ${error.cause}`;

/** One page's failure as R11's stop text: the bank's refusal, GGG's rate limit, or the failure's class or cause. */
const stopOf = (error: ClientError): string => {
  if (error.kind === 'refused') {
    return error.reason === 'budget' ? STOPS.budget : `a page failed: ${error.reason}`;
  }
  if (error.kind === 'trade-error' && error.class === 'rate-limited') {
    return STOPS.rateLimited;
  }
  return failedStop(error);
};

/** R11: the wait a refusal asks for, 0 when it asks none. */
const waitOf = (error: ClientError): number =>
  error.kind === 'refused' && error.reason === 'budget'
    ? Math.min(error.retryAfterMs ?? 0, MAX_REFUSAL_WAIT_MS)
    : 0;

type Page =
  | { readonly ok: true; readonly value: Trade2SearchResult }
  | { readonly ok: false; readonly stop: string };

/** The last listing of the boundary fetch that answered with a price, as R6's inclusive cursor. */
const cursorFrom = (listings: readonly Trade2Listing[]): OwnShopPage | null => {
  const price = listings.findLast((l) => l.listing.price !== undefined)?.listing.price;
  return price === undefined
    ? null
    : { kind: 'after', currency: price.currency, amount: price.amount };
};

type Seen = { readonly order: ListingId[]; readonly set: Set<ListingId> };

/** Adds a page's ids, answering how many were new. */
const addIds = (seen: Seen, ids: readonly ListingId[]): number => {
  const fresh = ids.filter((id) => !seen.set.has(id));
  for (const id of fresh) {
    seen.set.add(id);
    seen.order.push(id);
  }
  return fresh.length;
};

/** What every request of the walk carries. */
const callOf = (deps: WalkDeps, signal: AbortSignal) =>
  ({ priority: 'background', origin: deps.origin ?? SHOP_ORIGIN, signal }) as const;

/** The walk's sends and counts, over one call's deps and input (closure state, no shared module state). */
const createWalker = (deps: WalkDeps, input: WalkInput) => {
  const counts = { searches: 0, fetches: 0, fetchRefused: false };
  const boundary: Trade2Listing[] = [];
  const call = callOf(deps, input.signal);

  const search = async (page: OwnShopPage): ReturnType<Trade2Client['ownShopSearch']> => {
    const answer = await deps.trade2.ownShopSearch({
      ...call,
      league: input.league,
      account: input.account,
      page,
    });
    // A request the client refused before any grant was never sent.
    counts.searches += Number(answer.ok || answer.error.kind !== 'refused');
    return answer;
  };

  /** R11: a page after the first waits out one bank refusal with a retry time, then sends once more. */
  const pageAfterFirst = async (page: OwnShopPage): Promise<Page> => {
    const first = await search(page);
    if (first.ok) {
      return { ok: true, value: first.value };
    }
    const waitMs = waitOf(first.error);
    if (waitMs <= 0) {
      return { ok: false, stop: stopOf(first.error) };
    }
    const slept = await deps.sleep(waitMs, input.signal).then(
      () => true,
      () => false,
    );
    if (!slept) {
      return { ok: false, stop: STOPS.aborted };
    }
    const again = await search(page);
    return again.ok ? { ok: true, value: again.value } : { ok: false, stop: stopOf(again.error) };
  };

  const noteFetch = (asked: number, outcome: Trade2FetchOutcome): void => {
    counts.fetches += chunksSent(asked, outcome.unasked.length);
    counts.fetchRefused ||= outcome.error?.kind === 'refused';
    boundary.push(...outcome.listings);
  };

  /** R9, R12: the page's last 10 ids fetched under its query id and record. */
  const cursorOf = async (page: Trade2SearchResult): Promise<OwnShopPage | null> => {
    const queryId = page.answer.id;
    if (queryId === undefined) {
      return null;
    }
    const ids = page.answer.result.slice(-CHUNK_IDS);
    const fetched = await deps.trade2.fetch({
      ...call,
      league: input.league,
      queryId,
      ids,
      parentId: page.recordId,
    });
    if (!fetched.ok) {
      counts.fetchRefused ||= fetched.error.kind === 'refused';
      return null;
    }
    noteFetch(ids.length, fetched.value);
    return cursorFrom(fetched.value.listings);
  };

  return { counts, boundary, search, pageAfterFirst, cursorOf };
};

type Walker = ReturnType<typeof createWalker>;
type Paged = { readonly pages: number; readonly stopped: string | null };

/** One after page: the stop that ends the walk, or the page. */
const nextPage = async (walker: Walker, page: Trade2SearchResult, seen: Seen): Promise<Page> => {
  const cursor = await walker.cursorOf(page);
  if (cursor === null) {
    return { ok: false, stop: STOPS.unpriced };
  }
  const next = await walker.pageAfterFirst(cursor);
  if (next.ok && addIds(seen, next.value.answer.result) === 0) {
    return { ok: false, stop: STOPS.noNewIds };
  }
  return next;
};

const morePages = (page: Trade2SearchResult, total: number | null, seen: Seen): boolean =>
  page.answer.result.length === PAGE_IDS && total !== null && seen.set.size < total;

/** R9: more pages while the page was full, the total is known, the shop is not yet seen whole and pages remain. */
const walkPages = async (walker: Walker, first: Trade2SearchResult, seen: Seen): Promise<Paged> => {
  const { total } = first.answer;
  let page = first;
  let pages = 1;
  while (morePages(page, total, seen)) {
    if (pages >= MAX_PAGES) {
      return { pages, stopped: STOPS.pageCap };
    }
    const next = await nextPage(walker, page, seen);
    pages += Number(next.ok || next.stop === STOPS.noNewIds);
    if (!next.ok) {
      return { pages, stopped: next.stop };
    }
    page = next.value;
  }
  return { pages, stopped: null };
};

/** R10: a walk that paged and ran to its end covers the far side with one tail page. */
const tailOf = async (walker: Walker, paged: Paged, seen: Seen): Promise<string | null> => {
  if (paged.pages <= 1 || paged.stopped !== null) {
    return paged.stopped;
  }
  const tail = await walker.pageAfterFirst({ kind: 'tail' });
  if (!tail.ok) {
    return tail.stop;
  }
  addIds(seen, tail.value.answer.result);
  return null;
};

/** One walk of the watched account's shop. `refused` only for the first page: R3 decides its outcome. */
export const walkShop = async (deps: WalkDeps, input: WalkInput): Promise<WalkResult> => {
  const walker = createWalker(deps, input);
  const first = await walker.search({ kind: 'first' });
  if (!first.ok) {
    return { kind: 'refused', error: first.error };
  }
  const seen: Seen = { order: [], set: new Set() };
  addIds(seen, first.value.answer.result);
  const paged = await walkPages(walker, first.value, seen);
  const stopped = await tailOf(walker, paged, seen);
  return {
    kind: 'walked',
    ids: seen.order,
    total: first.value.answer.total,
    firstQueryId: first.value.answer.id ?? null,
    firstRecordId: first.value.recordId,
    searches: walker.counts.searches,
    fetches: walker.counts.fetches,
    pages: paged.pages,
    stopped,
    boundary: walker.boundary,
    fetchRefused: walker.counts.fetchRefused,
  };
};
