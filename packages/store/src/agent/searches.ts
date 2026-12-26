// The agent_searches statements (S34 R12, R13, R17): append-only, one INSERT per call, and the replay reads
// on the read connection, each answering Err(store.read) on any failure (S5 R14).
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type CompiledQuery,
} from 'kysely';
import { z } from 'zod';
import { LeagueIdSchema, type Result } from '@exile-workbench/contracts';
import type { StoreReadError } from '../errors.ts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { Writer } from '../writer/writer.ts';
import type { AgentSearchDraft, AgentSearchRow, AgentSearchesStore } from './types.ts';

type AgentDb = Pick<DB, ModuleTables['agent']>;

/** A queued op's fixed share of the queue bound beside its text bytes (S5 R20). */
const OP_OVERHEAD_BYTES = 64;

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (pricing/queries.ts).
export const agentDb = (): Kysely<AgentDb> =>
  new Kysely<AgentDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

export type AgentStoreDeps = {
  readonly writer: Pick<Writer, 'submit'>;
  /** Sees committed rows only (the read-only connection in the daemon). */
  readonly readDb: Database.Database;
  /** S5 R25: times each read. */
  readonly timed: <T>(name: string, read: () => T) => T;
};

const readError = (error: unknown): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail: error instanceof Error ? error.message : String(error) },
});

/** Runs `read`, answering Err(store.read) on any failure, never an empty answer (S5 R14). */
export const attempt = <T>(read: () => T): Result<T, StoreReadError> => {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return readError(error);
  }
};

/** One INSERT as an op: after it ran, the new row's id. */
export const insertOp = (
  kind: string,
  query: CompiledQuery,
  row: Readonly<Record<string, unknown>>,
): SqlOp & { readonly result: () => number } => {
  const state = { id: 0 };
  const bytes = query.parameters.reduce<number>(
    (sum, value) => sum + (typeof value === 'string' ? Buffer.byteLength(value, 'utf8') : 8),
    OP_OVERHEAD_BYTES,
  );
  return {
    kind,
    bytes,
    row,
    run: (db) => {
      state.id = Number(db.prepare(query.sql).run(...query.parameters).lastInsertRowid);
    },
    result: () => state.id,
  };
};

const insertQuery = (row: AgentSearchDraft): CompiledQuery =>
  agentDb()
    .insertInto('agent_searches')
    .values({
      ts: row.ts,
      league: row.league,
      query_hash: row.queryHash,
      shape_hash: row.shapeHash,
      query: row.query,
      top: row.top,
      offset: row.offset,
      query_id: row.queryId,
      total: row.total,
      result_ids: row.resultIds,
      listings: row.listings,
      fetch_error: row.fetchError,
      replay_of: row.replayOf,
      match: row.match,
      purpose: row.purpose,
      build: row.build,
      searches: row.searches,
      fetches: row.fetches,
    })
    .compile();

const RowsSchema = z.array(
  z.object({
    id: z.number(),
    ts: z.number(),
    league: LeagueIdSchema,
    query_hash: z.string(),
    shape_hash: z.string().nullable(),
    query: z.string(),
    top: z.number(),
    offset: z.number(),
    query_id: z.string().nullable(),
    total: z.number().nullable(),
    result_ids: z.string().nullable(),
    listings: z.string().nullable(),
    fetch_error: z.string().nullable(),
    replay_of: z.number().nullable(),
    match: z.enum(['exact', 'near']).nullable(),
    purpose: z.string(),
    build: z.string().nullable(),
    searches: z.number(),
    fetches: z.number(),
  }),
);

const rowsOf = (db: Database.Database, query: CompiledQuery): AgentSearchRow[] =>
  RowsSchema.parse(db.prepare(query.sql).all(...query.parameters)).map((row) => ({
    id: row.id,
    ts: row.ts,
    league: row.league,
    queryHash: row.query_hash,
    shapeHash: row.shape_hash,
    query: row.query,
    top: row.top,
    offset: row.offset,
    queryId: row.query_id,
    total: row.total,
    resultIds: row.result_ids,
    listings: row.listings,
    fetchError: row.fetch_error,
    replayOf: row.replay_of,
    match: row.match,
    purpose: row.purpose,
    build: row.build,
    searches: row.searches,
    fetches: row.fetches,
  }));

// R12: an anchor is a row holding the search's ids; page fetches and pure replays hold none.
const anchorsQuery = (
  key: { readonly league: string; readonly sinceTs: number; readonly limit: number } & (
    | { readonly column: 'query_hash'; readonly hash: string }
    | { readonly column: 'shape_hash'; readonly hash: string }
  ),
): CompiledQuery =>
  agentDb()
    .selectFrom('agent_searches')
    .selectAll()
    .where('league', '=', key.league)
    .where(key.column, '=', key.hash)
    .where('ts', '>=', key.sinceTs)
    .where('result_ids', 'is not', null)
    .orderBy('ts', 'desc')
    .orderBy('id', 'desc')
    .limit(key.limit)
    .compile();

const familyQuery = (rootId: number): CompiledQuery =>
  agentDb()
    .selectFrom('agent_searches')
    .selectAll()
    .where((eb) => eb.or([eb('id', '=', rootId), eb('replay_of', '=', rootId)]))
    .orderBy('ts', 'desc')
    .orderBy('id', 'desc')
    .compile();

export const createAgentSearchesStore = ({
  writer,
  readDb,
  timed,
}: AgentStoreDeps): AgentSearchesStore => ({
  insert: async (row) => {
    const op = insertOp('agent_searches', insertQuery(row), {
      league: row.league,
      queryHash: row.queryHash,
      replayOf: row.replayOf,
    });
    const result = await writer.submit(op);
    return result.ok ? { ok: true, value: op.result() } : result;
  },
  newestAnchor: ({ league, sinceTs, queryHash }) =>
    timed('agent.searches.newestAnchor', () =>
      attempt(
        () =>
          rowsOf(
            readDb,
            anchorsQuery({ league, sinceTs, limit: 1, column: 'query_hash', hash: queryHash }),
          )[0] ?? null,
      ),
    ),
  newestNear: ({ league, sinceTs, shapeHash, limit }) =>
    timed('agent.searches.newestNear', () =>
      attempt(() =>
        rowsOf(
          readDb,
          anchorsQuery({ league, sinceTs, limit, column: 'shape_hash', hash: shapeHash }),
        ),
      ),
    ),
  rowsOf: (rootId) =>
    timed('agent.searches.rowsOf', () => attempt(() => rowsOf(readDb, familyQuery(rootId)))),
});
