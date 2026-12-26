// The stash_tabs statements (S29 R9, R15): the one upsert of a listed tab set, the user's tracked choice and the read by tab index.
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  sql,
  type CompiledQuery,
} from 'kysely';
import { z } from 'zod';
import type { LeagueId } from '@exile-workbench/contracts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { StashTabDraft, StashTabRow } from './types.ts';

type StashDb = Pick<DB, ModuleTables['stash']>;

/** A queued op's fixed share of the queue bound beside its text bytes (S5 R20). */
export const OP_OVERHEAD_BYTES = 64;

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (pricing/queries.ts).
export const stashDb = (): Kysely<StashDb> =>
  new Kysely<StashDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

export const allOf = (db: Database.Database, q: CompiledQuery): unknown[] =>
  db.prepare(q.sql).all(...q.parameters);
export const runOf = (db: Database.Database, q: CompiledQuery): Database.RunResult =>
  db.prepare(q.sql).run(...q.parameters);

/** R9: GGG's tab of this type is tracked only by the user's choice (`old: PgArchiveStore.Writes.cs:1275-1286`). */
const UNTRACKED_TYPE = 'NormalStash';

// `WHERE true` lets SQLite read the upsert clause after `INSERT ... SELECT ... FROM`. Never `tracked` or `first_seen_at_ms`.
const upsertQuery = (league: string, rowsJson: string, nowMs: number): CompiledQuery =>
  stashDb()
    .insertInto('stash_tabs')
    .columns([
      'league',
      'id',
      'name',
      'type',
      'tab_index',
      'colour',
      'tracked',
      'first_seen_at_ms',
      'last_seen_at_ms',
    ])
    .expression(
      sql`SELECT ${league}, j.value ->> '$.id', j.value ->> '$.name', j.value ->> '$.type', j.value ->> '$.tabIndex', j.value ->> '$.colour', j.value ->> '$.type' <> ${UNTRACKED_TYPE}, ${nowMs}, ${nowMs} FROM json_each(${rowsJson}) AS j WHERE true`,
    )
    .onConflict((oc) =>
      oc.columns(['league', 'id']).doUpdateSet((eb) => ({
        name: eb.ref('excluded.name'),
        type: eb.ref('excluded.type'),
        tab_index: eb.ref('excluded.tab_index'),
        colour: eb.ref('excluded.colour'),
        last_seen_at_ms: eb.ref('excluded.last_seen_at_ms'),
      })),
    )
    .compile();

export const upsertTabsOp = (
  league: LeagueId,
  tabs: readonly StashTabDraft[],
  nowMs: number,
): SqlOp => {
  const rowsJson = JSON.stringify(tabs);
  return {
    kind: 'stash_tabs',
    bytes: Buffer.byteLength(rowsJson, 'utf8') + OP_OVERHEAD_BYTES,
    row: { league, tabs: tabs.length },
    run: (db) => {
      runOf(db, upsertQuery(league, rowsJson, nowMs));
    },
  };
};

type Tracking = {
  readonly league: LeagueId;
  readonly id: string;
  readonly tracked: StashTabRow['tracked'];
};

const trackQuery = ({ league, id, tracked }: Tracking): CompiledQuery =>
  stashDb()
    .updateTable('stash_tabs')
    .set({ tracked: Number(tracked) })
    .where('league', '=', league)
    .where('id', '=', id)
    .where('tracked', '<>', Number(tracked))
    .compile();

const existsQuery = ({ league, id }: Tracking): CompiledQuery =>
  stashDb()
    .selectFrom('stash_tabs')
    .select('id')
    .where('league', '=', league)
    .where('id', '=', id)
    .compile();

/** R15's idempotent choice: after it ran, whether the row changed, held the value already or does not exist. */
export const setTrackedOp = (
  o: Tracking,
): SqlOp & { readonly result: () => 'changed' | 'same' | 'not-found' } => {
  const state: { answer: 'changed' | 'same' | 'not-found' } = { answer: 'not-found' };
  return {
    kind: 'stash_tabs.tracked',
    bytes: Buffer.byteLength(o.id, 'utf8') + OP_OVERHEAD_BYTES,
    row: { league: o.league, id: o.id, tracked: o.tracked },
    run: (db) => {
      const changed = runOf(db, trackQuery(o)).changes > 0;
      const known = changed || allOf(db, existsQuery(o)).length > 0;
      const unchanged = known ? 'same' : 'not-found';
      state.answer = changed ? 'changed' : unchanged;
    },
    result: () => state.answer,
  };
};

export const tabsQuery = (league: string): CompiledQuery =>
  stashDb()
    .selectFrom('stash_tabs')
    .selectAll()
    .where('league', '=', league)
    .orderBy('tab_index')
    .orderBy('id')
    .compile();

const TabRowsSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    type: z.string(),
    tab_index: z.number(),
    colour: z.string().nullable(),
    tracked: z.number(),
    first_seen_at_ms: z.number(),
    last_seen_at_ms: z.number(),
  }),
);

export const tabsOf = (db: Database.Database, league: LeagueId): StashTabRow[] =>
  TabRowsSchema.parse(allOf(db, tabsQuery(league))).map((row) => ({
    id: row.id,
    name: row.name,
    type: row.type,
    tabIndex: row.tab_index,
    colour: row.colour,
    tracked: row.tracked === 1,
    firstSeenAtMs: row.first_seen_at_ms,
    lastSeenAtMs: row.last_seen_at_ms,
  }));
