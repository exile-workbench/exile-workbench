// The scanner's pick window (S29 R2): queries first seen 30 min to 48 h ago, at most 3 per tick, at most 10 listings each.
import type { LeagueId } from '@exile-workbench/contracts';
import type { ScannerStore } from '@exile-workbench/store';

type PickInput = Parameters<ScannerStore['pick']>[0];

const OLDEST_MS = 172_800_000;
const YOUNGEST_MS = 1_800_000;
const MAX_QUERIES = 3;
/** R2: one fetch chunk of a query's listings. */
const MAX_LISTINGS = 10;

export const pickInputOf = (o: {
  readonly league: LeagueId;
  readonly nowMs: number;
  readonly ownAccounts: readonly string[];
  /** A test override of R2's 10. */
  readonly perQuery?: number;
}): PickInput => ({
  league: o.league,
  fromTs: o.nowMs - OLDEST_MS,
  toTs: o.nowMs - YOUNGEST_MS,
  limit: MAX_QUERIES,
  perQuery: o.perQuery ?? MAX_LISTINGS,
  ownAccounts: o.ownAccounts,
});
