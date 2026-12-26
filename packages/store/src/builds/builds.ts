// The builds store (S35 R11-R15): the three upserts by old id in ops of at most 500 rows, each answering the rows it
// inserted or changed, and the list and summary reads on the read connection, each answering Err(store.read) on any failure.
import type Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';
import type { Writer } from '../writer/writer.ts';
import { listOf } from './list.ts';
import { readBuildLines, type BuildLines } from './rebuild.ts';
import { attempt } from './sql.ts';
import { summaryOf } from './summary.ts';
import type { BuildCharacter, BuildRun, BuildSighting, BuildsStore } from './types.ts';
import { upsertOps } from './upserts.ts';

export type BuildsStoreDeps = {
  readonly writer: Pick<Writer, 'submit'>;
  /** Sees committed rows only (the read-only connection in the daemon). */
  readonly readDb: Database.Database;
  /** S5 R25: times each read. */
  readonly timed: <T>(name: string, read: () => T) => T;
  /** R12: the archive the export-pg build streams are read from. */
  readonly archiveFs: ArchiveFs;
  readonly yieldMacrotask: () => Promise<void>;
};

const readFailed = (error: unknown): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail: error instanceof Error ? error.message : String(error) },
});

/** R12: read every line before the first op; each op commits whole, so a re-run completes a broken one. */
const rebuildOf =
  (deps: BuildsStoreDeps): BuildsStore['rebuild'] =>
  async () => {
    let lines: BuildLines;
    try {
      lines = await readBuildLines({ fs: deps.archiveFs, yieldMacrotask: deps.yieldMacrotask });
    } catch (error) {
      return readFailed(error);
    }
    let changed = 0;
    for (const [table, rows] of [
      ['build_runs', lines.runs],
      ['build_characters', lines.characters],
      ['build_sightings', lines.sightings],
    ] as const) {
      const result = await upsertAll(deps.writer, table, rows);
      if (!result.ok) {
        return result;
      }
      changed += result.value;
    }
    return {
      ok: true,
      value: {
        runs: lines.runs.length,
        characters: lines.characters.length,
        sightings: lines.sightings.length,
        skipped: lines.skipped,
        changed,
      },
    };
  };

// The ops go one after another; the first refused one ends the call with its error (each op commits whole, R12).
const upsertAll = async (
  writer: BuildsStoreDeps['writer'],
  table: Parameters<typeof upsertOps>[0],
  rows: readonly (BuildRun | BuildCharacter | BuildSighting)[],
): Promise<Result<number, StoreWriteError>> => {
  let changed = 0;
  for (const op of upsertOps(table, rows)) {
    const result = await writer.submit(op);
    if (!result.ok) {
      return result;
    }
    changed += op.result();
  }
  return { ok: true, value: changed };
};

export const createBuildsStore = (deps: BuildsStoreDeps): BuildsStore => {
  const { writer, readDb, timed } = deps;
  return {
    upsertRuns: async (rows) => upsertAll(writer, 'build_runs', rows),
    upsertCharacters: async (rows) => upsertAll(writer, 'build_characters', rows),
    upsertSightings: async (rows) => upsertAll(writer, 'build_sightings', rows),
    list: (query) => timed('builds.list', () => attempt(() => listOf(readDb, query))),
    summary: (league) => timed('builds.summary', () => attempt(() => summaryOf(readDb, league))),
    rebuild: rebuildOf(deps),
  };
};
