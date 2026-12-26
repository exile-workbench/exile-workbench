// The builds store's types (S35 R11-R15): the three build tables' rows by old id, the list query and the summary.
import type { AgentBuildsQuery, LeagueId, Result } from '@exile-workbench/contracts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';

/** One `build_runs` row (the old `build_snapshots`, `source` `export-pg`). */
export type BuildRun = {
  readonly id: number;
  readonly league: string;
  readonly version: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly ok: boolean | null;
  readonly error: string | null;
  readonly characters: number | null;
  readonly source: string;
};

/** One `build_characters` row by old id. */
export type BuildCharacter = {
  readonly id: number;
  readonly league: string;
  readonly account: string;
  readonly name: string;
  readonly class: string | null;
  readonly mainSkill: string | null;
  readonly level: number | null;
  readonly itemSetHash: string;
  readonly payload: string;
  readonly firstSeenAt: number;
  readonly lastSeenAt: number;
  readonly lastRunId: number;
};

/** One `build_sightings` row. */
export type BuildSighting = {
  readonly runId: number;
  readonly characterId: number;
  readonly seenAt: number;
};

/** R13: the list's filters over the characters of one league. */
export type BuildListQuery = Omit<AgentBuildsQuery, 'game'> & { readonly league: LeagueId };

/** R13: one character at its newest row; `pob` the payload's `pathOfBuildingExport` when the query asked for PoB, else null. */
export type BuildListRow = {
  readonly account: string;
  readonly name: string;
  readonly class: string | null;
  readonly mainSkill: string | null;
  readonly level: number | null;
  readonly firstSeenAt: number;
  readonly lastSeenAt: number;
  readonly lastRunId: number;
  readonly pob: string | null;
};

export type BuildList = { readonly total: number; readonly rows: readonly BuildListRow[] };

export type BuildCount = { readonly name: string; readonly count: number };

/** R14: the league's newest ok run, its newest run in any state (else any league's newest), the counts over `snapshot`. */
export type BuildSummary = {
  readonly snapshot: BuildRun | null;
  readonly latestRun: BuildRun | null;
  readonly characters: number;
  readonly classes: readonly BuildCount[];
  readonly skills: readonly BuildCount[];
};

/** R12: the rows read from each stream (newest line per key), the lines skipped, and the rows the upserts changed. */
type BuildsRebuildReport = {
  readonly runs: number;
  readonly characters: number;
  readonly sightings: number;
  readonly skipped: number;
  readonly changed: number;
};

/** `Store.builds`: the builds module only (R11). Upserts answer the rows changed. */
export type BuildsStore = {
  readonly upsertRuns: (rows: readonly BuildRun[]) => Promise<Result<number, StoreWriteError>>;
  readonly upsertCharacters: (
    rows: readonly BuildCharacter[],
  ) => Promise<Result<number, StoreWriteError>>;
  readonly upsertSightings: (
    rows: readonly BuildSighting[],
  ) => Promise<Result<number, StoreWriteError>>;
  readonly list: (query: BuildListQuery) => Result<BuildList, StoreReadError>;
  readonly summary: (league: LeagueId) => Result<BuildSummary, StoreReadError>;
  /** R12: `daemon --rebuild builds`: the game's three export-pg build streams upserted by old id. */
  readonly rebuild: () => Promise<Result<BuildsRebuildReport, StoreReadError | StoreWriteError>>;
};
