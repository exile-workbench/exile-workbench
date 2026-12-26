// The shop-watch store's types (S12a TypeScript surface, `S12a:161-178`): S12b and S12c build on these names (D-S12aP-8).
import type { LeagueId, ListingId, Result } from '@exile-workbench/contracts';
import type { ArchiveRef } from '../archive/types.ts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';

export type GoneKind = 'vanished' | 'delisted';

/** The newest `my_listing_asks` row of an own listing (R15). */
export type OwnAsk = {
  readonly atMs: number;
  readonly amount: number | null;
  readonly currency: string | null;
  readonly priceType: string | null;
  readonly indexedAtMs: number | null;
  readonly archive: ArchiveRef;
  readonly resultIndex: number;
};

export type OwnListing = {
  readonly league: LeagueId;
  readonly listingId: ListingId;
  readonly account: string;
  readonly firstSeenMs: number;
  readonly lastSeenMs: number;
  readonly goneAtMs: number | null;
  readonly goneKind: GoneKind | null;
  readonly ask: OwnAsk | null;
};

export type ShopPollView = {
  readonly id: number;
  readonly ts: number;
  readonly league: LeagueId;
  readonly account: string;
  readonly total: number | null;
  readonly seen: number;
  readonly baseline: boolean;
  readonly refusal: string | null;
  readonly stamped: number;
  readonly added: number;
};

/** `ctx.peers.shopWatch` (R26, R27): S12b and S12c read the user's shop only through it. */
export type ShopWatchPeer = {
  /** The watched account (R1). */
  readonly account: () => string | null;
  readonly listings: (
    league: LeagueId,
    o: { readonly gone: boolean },
  ) => Result<readonly OwnListing[], StoreReadError>;
  /** From memory (CR7). */
  readonly lastBaseline: (league: LeagueId) => ShopPollView | null;
};

/** One `shop_polls` row as stored, camelCase, the 0/1 columns as booleans. */
export type ShopPollRow = {
  readonly id: number;
  readonly ts: number;
  readonly league: LeagueId;
  readonly account: string;
  readonly total: number | null;
  readonly searched: number;
  readonly resolved: number;
  readonly seen: number;
  readonly searches: number;
  readonly fetches: number;
  readonly stopped: string | null;
  readonly baseline: boolean;
  readonly delisted: boolean;
  readonly refusal: string | null;
  readonly collapseTotal: number | null;
  readonly collapsePolls: number | null;
  readonly stamped: number;
  readonly added: number;
  readonly stockHash: string;
  readonly evidence: string;
};

/** One poll's write (R17): its row, the enumerated and resolved ids as one union, and the ids it stamps gone. */
export type ShopPollWrite = {
  readonly poll: Omit<ShopPollRow, 'id'>;
  readonly seenIds: readonly ListingId[];
  readonly stamps: readonly { readonly listingId: ListingId; readonly kind: GoneKind }[];
};

/** What a committed poll answers: its id, and each stamped row its sighting cleared (R21). */
export type RecordedPoll = {
  readonly pollId: number;
  readonly relisted: readonly {
    readonly listingId: ListingId;
    readonly goneAtPollId: number | null;
  }[];
};

/** The judge's inputs, read at a tick's start (R22). */
export type JudgeInputs = {
  readonly baseline: {
    readonly pollId: number;
    readonly ts: number;
    readonly total: number;
    readonly delisted: boolean;
    /** The baseline before it, null when it is the only one or a re-base (`delisted`) started its chain (R20). */
    readonly prevBaselineTs: number | null;
  } | null;
  readonly lastObserved: number | null;
  readonly collapse: { readonly total: number; readonly polls: number } | null;
};

/** `ctx.store.shopWatch`: the shop-watch module only. */
export type ShopWatchStore = {
  readonly recordPoll: (write: ShopPollWrite) => Promise<Result<RecordedPoll, StoreWriteError>>;
  readonly newestPolls: (
    league: LeagueId,
    account: string,
    n: number,
  ) => Result<readonly ShopPollRow[], StoreReadError>;
  readonly listings: (
    league: LeagueId,
    account: string,
    o: { readonly gone: boolean },
  ) => Result<readonly OwnListing[], StoreReadError>;
  readonly newestAsks: (
    league: LeagueId,
    ids: readonly ListingId[],
  ) => Result<ReadonlyMap<ListingId, OwnAsk>, StoreReadError>;
  readonly judgeInputs: (league: LeagueId, account: string) => Result<JudgeInputs, StoreReadError>;
};
