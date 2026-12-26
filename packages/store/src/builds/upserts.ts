// The three build upserts by old id (S35 R11, R12): one INSERT ... SELECT over a bound JSON array per op of at most 500 rows,
// a conflicting row rewritten only when a column differs, so a second run of the same rows changes nothing; no row is ever removed.
import type Database from 'better-sqlite3';
import { sql, type CompiledQuery } from 'kysely';
import type { SqlOp } from '../writer/ops.ts';
import { buildsDb } from './sql.ts';
import type { BuildCharacter, BuildRun, BuildSighting } from './types.ts';

/** R12: at most this many rows in one op. */
export const BUILD_UPSERT_ROWS = 500;

/** A queued op's fixed share of the queue bound beside its text bytes (S5 R20). */
const OP_OVERHEAD_BYTES = 64;

const runsQuery = (rowsJson: string): CompiledQuery =>
  buildsDb()
    .insertInto('build_runs')
    .columns([
      'id',
      'league',
      'version',
      'started_at',
      'ended_at',
      'ok',
      'error',
      'characters',
      'source',
    ])
    .expression(
      sql`SELECT j.value ->> '$.id', j.value ->> '$.league', j.value ->> '$.version', j.value ->> '$.startedAt', j.value ->> '$.endedAt', j.value ->> '$.ok', j.value ->> '$.error', j.value ->> '$.characters', j.value ->> '$.source' FROM json_each(${rowsJson}) AS j WHERE true`,
    )
    .onConflict((oc) =>
      oc
        .column('id')
        .doUpdateSet((eb) => ({
          league: eb.ref('excluded.league'),
          version: eb.ref('excluded.version'),
          started_at: eb.ref('excluded.started_at'),
          ended_at: eb.ref('excluded.ended_at'),
          ok: eb.ref('excluded.ok'),
          error: eb.ref('excluded.error'),
          characters: eb.ref('excluded.characters'),
          source: eb.ref('excluded.source'),
        }))
        .where(
          sql<boolean>`(build_runs.league, build_runs.version, build_runs.started_at, build_runs.ended_at, build_runs.ok, build_runs.error, build_runs.characters, build_runs.source) IS NOT (excluded.league, excluded.version, excluded.started_at, excluded.ended_at, excluded.ok, excluded.error, excluded.characters, excluded.source)`,
        ),
    )
    .compile();

const charactersQuery = (rowsJson: string): CompiledQuery =>
  buildsDb()
    .insertInto('build_characters')
    .columns([
      'id',
      'league',
      'account',
      'name',
      'class',
      'main_skill',
      'level',
      'item_set_hash',
      'payload',
      'first_seen_at',
      'last_seen_at',
      'last_run_id',
    ])
    .expression(
      sql`SELECT j.value ->> '$.id', j.value ->> '$.league', j.value ->> '$.account', j.value ->> '$.name', j.value ->> '$.class', j.value ->> '$.mainSkill', j.value ->> '$.level', j.value ->> '$.itemSetHash', j.value ->> '$.payload', j.value ->> '$.firstSeenAt', j.value ->> '$.lastSeenAt', j.value ->> '$.lastRunId' FROM json_each(${rowsJson}) AS j WHERE true`,
    )
    .onConflict((oc) =>
      oc
        .column('id')
        .doUpdateSet((eb) => ({
          league: eb.ref('excluded.league'),
          account: eb.ref('excluded.account'),
          name: eb.ref('excluded.name'),
          class: eb.ref('excluded.class'),
          main_skill: eb.ref('excluded.main_skill'),
          level: eb.ref('excluded.level'),
          item_set_hash: eb.ref('excluded.item_set_hash'),
          payload: eb.ref('excluded.payload'),
          first_seen_at: eb.ref('excluded.first_seen_at'),
          last_seen_at: eb.ref('excluded.last_seen_at'),
          last_run_id: eb.ref('excluded.last_run_id'),
        }))
        .where(
          sql<boolean>`(build_characters.league, build_characters.account, build_characters.name, build_characters.class, build_characters.main_skill, build_characters.level, build_characters.item_set_hash, build_characters.payload, build_characters.first_seen_at, build_characters.last_seen_at, build_characters.last_run_id) IS NOT (excluded.league, excluded.account, excluded.name, excluded.class, excluded.main_skill, excluded.level, excluded.item_set_hash, excluded.payload, excluded.first_seen_at, excluded.last_seen_at, excluded.last_run_id)`,
        ),
    )
    .compile();

const sightingsQuery = (rowsJson: string): CompiledQuery =>
  buildsDb()
    .insertInto('build_sightings')
    .columns(['run_id', 'character_id', 'seen_at'])
    .expression(
      sql`SELECT j.value ->> '$.runId', j.value ->> '$.characterId', j.value ->> '$.seenAt' FROM json_each(${rowsJson}) AS j WHERE true`,
    )
    .onConflict((oc) =>
      oc
        .columns(['run_id', 'character_id'])
        .doUpdateSet((eb) => ({ seen_at: eb.ref('excluded.seen_at') }))
        .where(sql<boolean>`build_sightings.seen_at IS NOT excluded.seen_at`),
    )
    .compile();

type BuildTable = 'build_runs' | 'build_characters' | 'build_sightings';

const QUERIES: Readonly<Record<BuildTable, (rowsJson: string) => CompiledQuery>> = {
  build_runs: runsQuery,
  build_characters: charactersQuery,
  build_sightings: sightingsQuery,
} as const;

/** One op over at most BUILD_UPSERT_ROWS rows: after it ran, the rows it inserted or changed. */
const upsertOp = (
  table: BuildTable,
  rows: readonly (BuildRun | BuildCharacter | BuildSighting)[],
): SqlOp & { readonly result: () => number } => {
  const rowsJson = JSON.stringify(rows);
  const state = { changed: 0 };
  return {
    kind: table,
    bytes: Buffer.byteLength(rowsJson, 'utf8') + OP_OVERHEAD_BYTES,
    row: { table, rows: rows.length },
    run: (db: Database.Database) => {
      const q = QUERIES[table](rowsJson);
      state.changed = db.prepare(q.sql).run(...q.parameters).changes;
    },
    result: () => state.changed,
  };
};

/** R12: the rows in order, cut into ops of at most BUILD_UPSERT_ROWS. */
export const upsertOps = (
  table: BuildTable,
  rows: readonly (BuildRun | BuildCharacter | BuildSighting)[],
): readonly (SqlOp & { readonly result: () => number })[] => {
  const ops: (SqlOp & { readonly result: () => number })[] = [];
  for (let start = 0; start < rows.length; start += BUILD_UPSERT_ROWS) {
    ops.push(upsertOp(table, rows.slice(start, start + BUILD_UPSERT_ROWS)));
  }
  return ops;
};
