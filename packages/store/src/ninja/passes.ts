// ninja_passes writes and reads (S8 R10, data): one insert per complete pass through the writer, the newest rows per league,
// one row's payload. Never deleted (S5 R27). The one UPDATE is S17 R15's cold move in the insert's op: a league's payloads past its
// newest 7 become '' (X56, the MUTABLE_TABLES entry), every body already an archive line.
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  sql,
  type Selectable,
} from 'kysely';
import { z } from 'zod';
import type { Result } from '@exile-workbench/contracts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { Writer } from '../writer/writer.ts';

/** The ninja module's tables (S5 R5): every query here compiles only against them. */
type NinjaDb = Pick<DB, ModuleTables['ninja']>;

/** One stored pass, as read. */
export type NinjaPassRow = Readonly<
  Omit<Selectable<NinjaDb['ninja_passes']>, 'id'> & { id: number }
>;

/** One pass to store: every column but the rowid. */
export type NinjaPassInsert = Omit<NinjaPassRow, 'id'>;

export type NinjaStoreDeps = {
  readonly writer: Writer;
  /** Sees committed rows only (the read-only connection in the daemon). */
  readonly readDb: Database.Database;
  /** S5 R25: times each read on the read connection. Untimed when absent. */
  readonly timed?: <T>(name: string, read: () => T) => T;
};

export type NinjaStore = {
  /** `Ok` with the row's id once its batch commits, `Err` when the writer refuses or the database rejects it. */
  readonly insertPass: (row: NinjaPassInsert) => Promise<Result<{ id: number }, StoreWriteError>>;
  /** The newest `n` rows of `league`, by `ts` then `id`, both descending. */
  readonly newest: (league: string, n: number) => Result<NinjaPassRow[], StoreReadError>;
  /** S17 R17: the row's payload, `''` once moved cold, null for an unknown id. */
  readonly payloadOf: (id: number) => Result<string | null, StoreReadError>;
};

/** S17 R15: a league keeps its newest 7 payloads in SQLite. */
const HOT_PAYLOADS = 7;

/** A queued op's fixed share of the queue bound beside its text bytes (S5 R20). */
const OP_OVERHEAD_BYTES = 64;

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (S5 R6).
const ninjaDb = (): Kysely<NinjaDb> =>
  new Kysely<NinjaDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

const untimed = <T>(_name: string, read: () => T): T => read();

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readError = (detail: string): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail },
});

const NinjaPassRowSchema = z.object({
  id: z.number(),
  league: z.string(),
  ts: z.number(),
  first_download_ms: z.number(),
  currency_sha256: z.string(),
  divine_chaos: z.number(),
  exalted_per_divine: z.number(),
  types: z.string(),
  missing: z.string(),
  parts: z.string(),
  prices_v: z.number(),
  prices: z.string(),
  payload: z.string(),
});

const lastRowId = (db: Database.Database): number | null => {
  const value: unknown = db.prepare('SELECT last_insert_rowid()').pluck().get();
  if (typeof value === 'bigint') {
    return Number(value);
  }
  return typeof value === 'number' ? value : null;
};

const textBytes = (row: NinjaPassInsert): number =>
  [
    row.league,
    row.currency_sha256,
    row.types,
    row.missing,
    row.parts,
    row.prices,
    row.payload,
  ].reduce((sum, text) => sum + Buffer.byteLength(text, 'utf8'), 0);

type PassOp = { readonly op: SqlOp; readonly inserted: { id: number | null } };

/**
 * S17 R15: the league's payloads past its newest 7 become `''`. The `''` is SQL text (the `sql` template), never a bound
 * parameter: the statement guard admits only the literal for an `'empty'` column (S9 R2).
 */
const coldMove = (league: string) =>
  ninjaDb()
    .updateTable('ninja_passes')
    .set({ payload: sql<string>`''` })
    .where('league', '=', league)
    .where('payload', '<>', sql<string>`''`)
    .where('id', 'not in', (eb) =>
      eb
        .selectFrom('ninja_passes')
        .select('id')
        .where('league', '=', league)
        .orderBy('ts', 'desc')
        .orderBy('id', 'desc')
        .limit(HOT_PAYLOADS),
    )
    .compile();

/** One op that inserts one `ninja_passes` row, keeping its rowid for the caller, then moves the league's cold payloads (R15). */
const insertPassOp = (row: NinjaPassInsert): PassOp => {
  const compiled = ninjaDb().insertInto('ninja_passes').values(row).compile();
  const moved = coldMove(row.league);
  const inserted: { id: number | null } = { id: null };
  const op: SqlOp = {
    kind: 'ninja_passes',
    bytes: textBytes(row) + OP_OVERHEAD_BYTES,
    row,
    run: (db) => {
      db.prepare(compiled.sql).run(...compiled.parameters);
      inserted.id = lastRowId(db);
      db.prepare(moved.sql).run(...moved.parameters);
    },
  };
  return { op, inserted };
};

// S17 R16: one row's payload, '' once moved cold, null for an unknown id.
const payloadReader =
  (readDb: NinjaStoreDeps['readDb'], timed: NonNullable<NinjaStoreDeps['timed']>) =>
  (id: number): Result<string | null, StoreReadError> =>
    timed('ninja.payload-of', () => {
      const compiled = ninjaDb()
        .selectFrom('ninja_passes')
        .select('payload')
        .where('id', '=', id)
        .compile();
      let found: unknown;
      try {
        found = readDb
          .prepare(compiled.sql)
          .pluck()
          .get(...compiled.parameters);
      } catch (error) {
        return readError(messageOf(error));
      }
      if (found === undefined) {
        return { ok: true, value: null };
      }
      return typeof found === 'string'
        ? { ok: true, value: found }
        : readError('ninja_passes payload is not text');
    });

export const createNinjaStore = (deps: NinjaStoreDeps): NinjaStore => {
  const { writer, readDb } = deps;
  const timed = deps.timed ?? untimed;

  const insertPass = async (
    row: NinjaPassInsert,
  ): Promise<Result<{ id: number }, StoreWriteError>> => {
    const { op, inserted } = insertPassOp(row);
    const result = await writer.submit(op);
    if (!result.ok) {
      return result;
    }
    if (inserted.id === null) {
      return { ok: false, error: { code: 'store.write', detail: 'ninja_passes row id unknown' } };
    }
    return { ok: true, value: { id: inserted.id } };
  };

  const newest = (league: string, n: number): Result<NinjaPassRow[], StoreReadError> =>
    timed('ninja.newest', () => {
      const compiled = ninjaDb()
        .selectFrom('ninja_passes')
        .selectAll()
        .where('league', '=', league)
        .orderBy('ts', 'desc')
        .orderBy('id', 'desc')
        .limit(n)
        .compile();
      let found: unknown;
      try {
        found = readDb.prepare(compiled.sql).all(...compiled.parameters);
      } catch (error) {
        return readError(messageOf(error));
      }
      const parsed = z.array(NinjaPassRowSchema).safeParse(found);
      return parsed.success
        ? { ok: true, value: parsed.data }
        : readError(`ninja_passes row unreadable: ${parsed.error.message}`);
    });

  const payloadOf = payloadReader(readDb, timed);

  return { insertPass, newest, payloadOf };
};
