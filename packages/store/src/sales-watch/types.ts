// The sales-watch store's types (S12c R10, R11, R15, R18): the ledger write, its reads, and the peer the daemon's
// salesWatch module provides (D-S12cP-9: S12b's files and define-module.ts import them from the store barrel).
import type { LeagueId, ListingId, Result } from '@exile-workbench/contracts';
import type { ArchiveRef } from '../archive/types.ts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';

/** One history record as a `merchant_sales` row (R10), before its league and first_seen. */
export type LedgerRow = {
  readonly listingId: ListingId;
  readonly soldAt: number;
  readonly priceAmount: number;
  readonly priceCurrency: string;
  readonly chaosValue: number | null;
  readonly rateDivine: number | null;
  readonly rateExalted: number | null;
  /** The record's `item` object as JSON text. */
  readonly item: string;
  /** The `trade2-history` line that held the record (R14). */
  readonly archive: ArchiveRef;
  readonly resultIndex: number;
};

/** One tick's write (R10, R11): every record of the answer, and the own listing ids a fresh row may stamp. */
export type SalesWrite = {
  readonly league: LeagueId;
  readonly firstSeen: number;
  readonly rows: readonly LedgerRow[];
  readonly ownIds: ReadonlySet<ListingId>;
  readonly stampedAt: number;
};

export type SalesWriteResult = { readonly inserted: number; readonly stamped: number };

/** One `sold_stamps` row with its `merchant_sales` row's price (R15). */
export type SoldStamp = {
  readonly listingId: ListingId;
  readonly soldAt: number;
  readonly stampedAt: number;
  readonly sale: {
    readonly amount: number;
    readonly currency: string;
    readonly chaosValue: number | null;
    readonly item: string;
  };
};

/** One `merchant_sales` row as stored, camelCase. */
export type SaleRow = {
  readonly league: LeagueId;
  readonly listingId: ListingId;
  readonly soldAt: number;
  readonly priceAmount: number;
  readonly priceCurrency: string;
  readonly chaosValue: number | null;
  readonly rateDivine: number | null;
  readonly rateExalted: number | null;
  readonly item: string;
  readonly firstSeen: number;
  readonly archive: ArchiveRef;
  readonly resultIndex: number;
};

/** The Sales route's page key (R18): rows strictly before it, newest first. */
export type SalesCursor = { readonly soldAt: number; readonly listingId: ListingId };

/** `ctx.store.salesWatch`: the sales-watch module only. */
export type SalesWatchStore = {
  readonly record: (write: SalesWrite) => Promise<Result<SalesWriteResult, StoreWriteError>>;
  /** Per listing its newest stamp; `ids` null = every stamped listing of the league. */
  readonly newestStamps: (
    league: LeagueId,
    ids: readonly ListingId[] | null,
  ) => Result<readonly SoldStamp[], StoreReadError>;
  readonly salesPage: (
    league: LeagueId,
    before: SalesCursor | null,
    limit: number,
  ) => Result<
    { readonly rows: readonly SaleRow[]; readonly stamped: ReadonlySet<string> },
    StoreReadError
  >;
};

/** A listing's sale as the one sold rule answers it (R15). */
export type Sold = {
  readonly listingId: ListingId;
  readonly soldAt: number;
  readonly amount: number;
  readonly currency: string;
  readonly chaosValue: number | null;
};

/** `ctx.peers.salesWatch` (R15): every reader of "sold" calls one of these. */
export type SalesWatchPeer = {
  readonly soldOf: (league: LeagueId, listingId: ListingId) => Result<Sold | null, StoreReadError>;
  readonly soldMap: (league: LeagueId) => Result<ReadonlyMap<ListingId, Sold>, StoreReadError>;
};
