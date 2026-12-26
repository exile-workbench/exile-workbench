// The market-watch queue view (S12b R2, R3, R21): the league's runs and deferrals, read once and joined per listing.
import type Database from 'better-sqlite3';
import type { LeagueId, ListingId, Result } from '@exile-workbench/contracts';
import type { StoreLogger } from '../deps.ts';
import type { StoreReadError } from '../errors.ts';
import { deferralsOf, type Deferral } from './deferrals.ts';
import { newestRuns, type RunLink } from './runs.ts';

export type QueueView = {
  /** R2's `last_asked_at`: the newest run's ts, 0 when never asked. */
  readonly lastAskedAt: (id: ListingId) => number;
  readonly newestRun: (id: ListingId) => RunLink | null;
  /** Every run of the listing, newest first by check_id. */
  readonly runs: (id: ListingId) => readonly RunLink[];
  readonly deferral: (id: ListingId) => Deferral | null;
};

const NONE: readonly RunLink[] = [] as const;

export const queueView = (
  readDb: Database.Database,
  league: LeagueId,
  logger: StoreLogger,
): Result<QueueView, StoreReadError> => {
  const runs = newestRuns(readDb, league);
  if (!runs.ok) {
    return runs;
  }
  const deferrals = deferralsOf(readDb, league, logger);
  if (!deferrals.ok) {
    return deferrals;
  }
  const runsOf = (id: ListingId): readonly RunLink[] => runs.value.get(id) ?? NONE;
  return {
    ok: true,
    value: {
      lastAskedAt: (id) => runsOf(id)[0]?.ts ?? 0,
      newestRun: (id) => runsOf(id)[0] ?? null,
      runs: runsOf,
      deferral: (id) => deferrals.value.get(id) ?? null,
    },
  };
};
