// Describe and the account check (S12a R13, R14): the enumerated ids with no own ask, then the oldest asked ones, are
// fetched under the first page's query id, and every fetched listing must name the watched account.
import type { LeagueId, ListingId, Trade2Listing } from '@exile-workbench/contracts';
import type { OwnAsk, ShopWatchStore, StoreReadError } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import { chunksSent, SHOP_ORIGIN } from './walk.ts';

/** R13: at most 50 ids with no ask, then the 10 oldest asked. */
const UNASKED_PICKS = 50;
const OLDEST_PICKS = 10;
/** S3 R13: a fetch asks at most 10 ids. */
const CHUNK_IDS = 10;

export type DescribeVerdict =
  | { readonly kind: 'foreign'; readonly count: number }
  | { readonly kind: 'empty'; readonly refused: boolean }
  | { readonly kind: 'ok'; readonly fetches: number; readonly described: number }
  | { readonly kind: 'read-failed'; readonly error: StoreReadError };

type Asked = { readonly id: ListingId; readonly atMs: number };

const oldestFirst = (a: Asked, b: Asked): number => {
  if (a.atMs !== b.atMs) {
    return a.atMs - b.atMs;
  }
  return a.id < b.id ? -1 : Number(a.id > b.id);
};

/** R13 (E-S12a-10): picked by the newest asks read, never by a stored position (X50). */
export const pickDescribe = (
  ids: readonly ListingId[],
  asks: ReadonlyMap<ListingId, OwnAsk>,
): readonly ListingId[] => {
  const unasked = ids.filter((id) => !asks.has(id)).slice(0, UNASKED_PICKS);
  const asked = ids
    .flatMap((id) => {
      const ask = asks.get(id);
      return ask === undefined ? [] : [{ id, atMs: ask.atMs }];
    })
    .toSorted(oldestFirst)
    .slice(0, OLDEST_PICKS)
    .map((a) => a.id);
  return [...unasked, ...asked];
};

export type DescribeDeps = {
  readonly trade2: Pick<Trade2Client, 'fetch'>;
  /** S28 R3: the job's origin, absent = PoE2's. */
  readonly origin?: string;
  readonly newestAsks: ShopWatchStore['newestAsks'];
};

export type DescribeInput = {
  readonly league: LeagueId;
  readonly account: string;
  readonly ids: readonly ListingId[];
  readonly queryId: string;
  readonly parentId: string | null;
  /** The boundary and sweep fetches' listings, checked with these (R14). */
  readonly boundary: readonly Trade2Listing[];
  readonly signal: AbortSignal;
};

type Fetched = {
  readonly listings: readonly Trade2Listing[];
  readonly fetches: number;
  readonly refused: boolean;
};

const chunksOf = (ids: readonly ListingId[]): ListingId[][] =>
  Array.from({ length: Math.ceil(ids.length / CHUNK_IDS) }, (_, i) =>
    ids.slice(i * CHUNK_IDS, (i + 1) * CHUNK_IDS),
  );

/** One fetch per chunk of 10, one at a time, under the first page's query id (R12). */
const fetchPicks = async (
  deps: DescribeDeps,
  input: DescribeInput,
  picks: readonly ListingId[],
): Promise<Fetched> => {
  const origin = deps.origin ?? SHOP_ORIGIN;
  const listings: Trade2Listing[] = [];
  let fetches = 0;
  let refused = false;
  for (const chunk of chunksOf(picks)) {
    if (input.signal.aborted) {
      break;
    }
    const answer = await deps.trade2.fetch({
      priority: 'background',
      origin,
      signal: input.signal,
      league: input.league,
      queryId: input.queryId,
      ids: chunk,
      parentId: input.parentId,
    });
    if (!answer.ok) {
      refused ||= answer.error.kind === 'refused';
      continue;
    }
    fetches += chunksSent(chunk.length, answer.value.unasked.length);
    refused ||= answer.value.error?.kind === 'refused';
    listings.push(...answer.value.listings);
  }
  return { listings, fetches, refused };
};

/** R14: a listing whose account is missing or another's counts foreign, compared ordinal. */
const foreignCount = (listings: readonly Trade2Listing[], account: string): number =>
  listings.filter((l) => l.listing.account?.name !== account).length;

/** R13, R14: the describe fetches, then the account check over every listing the tick fetched. */
export const describeAndCheck = async (
  deps: DescribeDeps,
  input: DescribeInput,
): Promise<DescribeVerdict> => {
  const asks = deps.newestAsks(input.league, input.ids);
  if (!asks.ok) {
    return { kind: 'read-failed', error: asks.error };
  }
  const fetched = await fetchPicks(deps, input, pickDescribe(input.ids, asks.value));
  const all = [...input.boundary, ...fetched.listings];
  const count = foreignCount(all, input.account);
  if (count > 0) {
    return { kind: 'foreign', count };
  }
  if (input.ids.length > 0 && all.length === 0) {
    return { kind: 'empty', refused: fetched.refused };
  }
  return { kind: 'ok', fetches: fetched.fetches, described: fetched.listings.length };
};
