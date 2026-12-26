// R14's summary: the league's newest ok run (`snapshot`), its newest run in any state, else the newest run of any league
// (`latestRun`, its `league` naming it), and the class and main-skill counts over `snapshot`'s sightings, each character once.
import type Database from 'better-sqlite3';
import { sql, type CompiledQuery } from 'kysely';
import { z } from 'zod';
import { allOf, buildsDb } from './sql.ts';
import type { BuildCount, BuildRun, BuildSummary } from './types.ts';

type RunPick = { readonly league: string | null; readonly okOnly: boolean };

const runQuery = ({ league, okOnly }: RunPick): CompiledQuery => {
  const all = buildsDb().selectFrom('build_runs').selectAll();
  const ofLeague = league === null ? all : all.where('league', '=', league);
  return (okOnly ? ofLeague.where('ok', '=', 1) : ofLeague)
    .orderBy('started_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .compile();
};

const RunRowsSchema = z.array(
  z.object({
    id: z.number(),
    league: z.string(),
    version: z.string(),
    started_at: z.number(),
    ended_at: z.number().nullable(),
    ok: z.number().nullable(),
    error: z.string().nullable(),
    characters: z.number().nullable(),
    source: z.string(),
  }),
);

const runOf = (db: Database.Database, pick: RunPick): BuildRun | null => {
  const row = RunRowsSchema.parse(allOf(db, runQuery(pick)))[0];
  return row === undefined
    ? null
    : {
        id: row.id,
        league: row.league,
        version: row.version,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        ok: row.ok === null ? null : row.ok === 1,
        error: row.error,
        characters: row.characters,
        source: row.source,
      };
};

// The sighting key (run_id, character_id) serves the run, the character's primary key its row.
const countsQuery = (runId: number, column: 'class' | 'main_skill'): CompiledQuery =>
  sql`SELECT c.${sql.ref(column)} AS name, count(DISTINCT c.account || char(0) || c.name) AS count FROM build_sightings AS s JOIN build_characters AS c ON c.id = s.character_id WHERE s.run_id = ${runId} AND c.${sql.ref(column)} IS NOT NULL GROUP BY c.${sql.ref(column)} ORDER BY count DESC, name`.compile(
    buildsDb(),
  );

const charactersQuery = (runId: number): CompiledQuery =>
  sql`SELECT count(DISTINCT c.account || char(0) || c.name) AS count FROM build_sightings AS s JOIN build_characters AS c ON c.id = s.character_id WHERE s.run_id = ${runId}`.compile(
    buildsDb(),
  );

const CountsSchema = z.array(z.object({ name: z.string(), count: z.number() }));
const CountSchema = z.tuple([z.object({ count: z.number() })]);

const countsOf = (
  db: Database.Database,
  runId: number,
  column: 'class' | 'main_skill',
): BuildCount[] => CountsSchema.parse(allOf(db, countsQuery(runId, column)));

export const summaryOf = (db: Database.Database, league: string): BuildSummary => {
  const snapshot = runOf(db, { league, okOnly: true });
  const latestRun =
    runOf(db, { league, okOnly: false }) ?? runOf(db, { league: null, okOnly: false });
  if (snapshot === null) {
    return { snapshot, latestRun, characters: 0, classes: [], skills: [] };
  }
  const [{ count }] = CountSchema.parse(allOf(db, charactersQuery(snapshot.id)));
  return {
    snapshot,
    latestRun,
    characters: count,
    classes: countsOf(db, snapshot.id, 'class'),
    skills: countsOf(db, snapshot.id, 'main_skill'),
  };
};
