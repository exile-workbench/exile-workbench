// The scanner store's types (S29 R2, R4, R5): what a tick re-fetches, what it writes and the vanishes another module reads.
import type { LeagueId, ListingId, QueryId, Result } from '@exile-workbench/contracts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';

/** One listing of a picked query: its newest snapshot's time and ask, which a vanish row carries (R4). */
type PickedListing = {
  readonly listingId: ListingId;
  readonly lastSeenAtMs: number;
  readonly askAmount: number | null;
  readonly askCurrency: string | null;
};

/** One query a tick re-fetches (R2), its listings by their lowest result index. */
export type PickedQuery = {
  readonly queryId: QueryId;
  readonly firstTs: number;
  /** Null = never scanned. */
  readonly lastScanTs: number | null;
  readonly listings: readonly PickedListing[];
};

export type PickInput = {
  readonly league: LeagueId;
  /** The window of the query's first snapshot, both ends in it. */
  readonly fromTs: number;
  readonly toTs: number;
  /** The most queries, and the most listings of each. */
  readonly limit: number;
  readonly perQuery: number;
  /** The user's account names, letter case aside (ASCII): their listings are no strangers'. Empty = none is left out. */
  readonly ownAccounts: readonly string[];
};

/** One query's scan (R4): only a complete one names vanished listings. */
export type ScanRunWrite = {
  readonly scannedAtMs: number;
  readonly league: LeagueId;
  readonly queryId: QueryId;
  readonly asked: number;
  readonly alive: number;
} & (
  | { readonly complete: true; readonly vanished: readonly PickedListing[] }
  | { readonly complete: false; readonly error: string }
);

/** The run's row id and how many vanish rows it added. */
export type ScanRunResult = { readonly runId: number; readonly vanished: number };

/** One `scan_vanishes` row as stored, camelCase. */
export type ScanVanish = {
  readonly vanishedAtMs: number;
  readonly league: LeagueId;
  readonly listingId: ListingId;
  readonly queryId: QueryId;
  readonly scanRunId: number;
  readonly lastSeenAtMs: number;
  readonly askAmount: number | null;
  readonly askCurrency: string | null;
};

/** `ctx.store.scanner`: the scanner module only. */
export type ScannerStore = {
  readonly pick: (input: PickInput) => Result<readonly PickedQuery[], StoreReadError>;
  readonly record: (run: ScanRunWrite) => Promise<Result<ScanRunResult, StoreWriteError>>;
  /** The vanishes written after `sinceMs`, oldest first. */
  readonly vanishes: (
    league: LeagueId,
    sinceMs: number,
  ) => Result<readonly ScanVanish[], StoreReadError>;
};
