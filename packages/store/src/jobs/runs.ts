// job_runs writes and reads (S10 R10, R12, R18, R21): one insert per ended child run through the writer, the newest rows of one job on the (job, id) index. Rows are append-only (CR1).
import type Database from 'better-sqlite3';
import {
  type CompiledQuery,
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
} from 'kysely';
import { z } from 'zod';
import type { Result } from '@exile-workbench/contracts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { Writer } from '../writer/writer.ts';

/** The jobs module's tables (S5 R5): every query here compiles only against them. */
type JobsDb = Pick<DB, ModuleTables['jobs']>;

// lift-verified 2026-10-30 naming-convention fires 14 times without it
/* eslint-disable @typescript-eslint/naming-convention -- S10 data: the row types carry the job_runs column names, declared field by field so no generated type reaches the store index (TS-DATA-6) */
/** One stored run, as read: the rowid and the 13 columns of `job_runs`. */
export type JobRunRecord = {
  readonly id: number;
  readonly job: string;
  readonly game: string | null;
  readonly trigger: string;
  readonly pid: number | null;
  readonly started_at: number;
  readonly ended_at: number;
  readonly outcome: string;
  readonly exit_code: number | null;
  readonly stopped_by: string | null;
  readonly error: string | null;
  readonly progress_n: number | null;
  readonly progress_m: number | null;
  readonly log_tail: string;
};

/** One run to store: every column but the rowid. */
export type JobRunInsert = {
  readonly job: string;
  readonly game: string | null;
  readonly trigger: string;
  readonly pid: number | null;
  readonly started_at: number;
  readonly ended_at: number;
  readonly outcome: string;
  readonly exit_code: number | null;
  readonly stopped_by: string | null;
  readonly error: string | null;
  readonly progress_n: number | null;
  readonly progress_m: number | null;
  readonly log_tail: string;
};
/* eslint-enable @typescript-eslint/naming-convention -- the column names end with the row types */

const JobRunRecordSchema = z.object({
  id: z.number(),
  job: z.string(),
  game: z.string().nullable(),
  trigger: z.string(),
  pid: z.number().nullable(),
  started_at: z.number(),
  ended_at: z.number(),
  outcome: z.string(),
  exit_code: z.number().nullable(),
  stopped_by: z.string().nullable(),
  error: z.string().nullable(),
  progress_n: z.number().nullable(),
  progress_m: z.number().nullable(),
  log_tail: z.string(),
});

export type JobRunsDeps = {
  readonly writer: Writer;
  /** Sees committed rows only (the read-only connection in the daemon). */
  readonly readDb: Database.Database;
  /** S5 R25: times each read on the read connection. Untimed when absent. */
  readonly timed?: <T>(name: string, read: () => T) => T;
};

export type JobRuns = {
  /** `Ok` with the row's id once its batch commits, `Err` when the writer refuses or the database rejects it. */
  readonly insertRun: (row: JobRunInsert) => Promise<Result<{ id: number }, StoreWriteError>>;
  /** The newest `n` rows of `job`, by `id` descending (R12). */
  readonly newestRuns: (job: string, n: number) => Result<JobRunRecord[], StoreReadError>;
  /** The newest row of `job` that ended `changed`, `null` with none (R18). */
  readonly newestChanged: (job: string) => Result<JobRunRecord | null, StoreReadError>;
  /** Up to `limit` rows of `job` with an id below `before` (from the newest when absent), by `id` descending (R21). */
  readonly runsPage: (
    job: string,
    page: { readonly limit: number; readonly before?: number },
  ) => Result<JobRunRecord[], StoreReadError>;
};

/** A queued op's fixed share of the queue bound beside its text bytes (S5 R20). */
const OP_OVERHEAD_BYTES = 64;

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (S5 R6).
const jobsDb = (): Kysely<JobsDb> =>
  new Kysely<JobsDb>({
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

const lastRowId = (db: Database.Database): number | null => {
  const value: unknown = db.prepare('SELECT last_insert_rowid()').pluck().get();
  if (typeof value === 'bigint') {
    return Number(value);
  }
  return typeof value === 'number' ? value : null;
};

const textBytes = (row: JobRunInsert): number =>
  [
    row.job,
    row.game ?? '',
    row.trigger,
    row.outcome,
    row.stopped_by ?? '',
    row.error ?? '',
    row.log_tail,
  ].reduce((sum, text) => sum + Buffer.byteLength(text, 'utf8'), 0);

type RunOp = { readonly op: SqlOp; readonly inserted: { id: number | null } };

/** One op that inserts one `job_runs` row, keeping its rowid for the caller. */
const insertRunOp = (row: JobRunInsert): RunOp => {
  const compiled = jobsDb().insertInto('job_runs').values(row).compile();
  const inserted: { id: number | null } = { id: null };
  const op: SqlOp = {
    kind: 'job_runs',
    bytes: textBytes(row) + OP_OVERHEAD_BYTES,
    row,
    run: (db) => {
      db.prepare(compiled.sql).run(...compiled.parameters);
      inserted.id = lastRowId(db);
    },
  };
  return { op, inserted };
};

/** Runs one compiled read on `readDb` and parses every row. */
const readRows = (
  readDb: Database.Database,
  compiled: CompiledQuery,
): Result<JobRunRecord[], StoreReadError> => {
  let found: unknown;
  try {
    found = readDb.prepare(compiled.sql).all(...compiled.parameters);
  } catch (error) {
    return readError(messageOf(error));
  }
  const parsed = z.array(JobRunRecordSchema).safeParse(found);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : readError(`job_runs row unreadable: ${parsed.error.message}`);
};

// Every read is one job's rows, newest first by id: the (job, id) index serves it.
const newestQuery = (job: string) =>
  jobsDb().selectFrom('job_runs').selectAll().where('job', '=', job).orderBy('id', 'desc');

export const createJobRuns = (deps: JobRunsDeps): JobRuns => {
  const { writer, readDb } = deps;
  const timed = deps.timed ?? untimed;

  const insertRun = async (row: JobRunInsert): Promise<Result<{ id: number }, StoreWriteError>> => {
    const { op, inserted } = insertRunOp(row);
    const result = await writer.submit(op);
    if (!result.ok) {
      return result;
    }
    if (inserted.id === null) {
      return { ok: false, error: { code: 'store.write', detail: 'job_runs row id unknown' } };
    }
    return { ok: true, value: { id: inserted.id } };
  };

  const newestRuns = (job: string, n: number): Result<JobRunRecord[], StoreReadError> =>
    timed('jobs.newest-runs', () => readRows(readDb, newestQuery(job).limit(n).compile()));

  const newestChanged = (job: string): Result<JobRunRecord | null, StoreReadError> =>
    timed('jobs.newest-changed', () => {
      const rows = readRows(
        readDb,
        newestQuery(job).where('outcome', '=', 'changed').limit(1).compile(),
      );
      return rows.ok ? { ok: true, value: rows.value[0] ?? null } : rows;
    });

  const runsPage = (
    job: string,
    page: { readonly limit: number; readonly before?: number },
  ): Result<JobRunRecord[], StoreReadError> =>
    timed('jobs.runs-page', () => {
      const { before } = page;
      const base = newestQuery(job);
      const bounded = before === undefined ? base : base.where('id', '<', before);
      return readRows(readDb, bounded.limit(page.limit).compile());
    });

  return { insertRun, newestRuns, newestChanged, runsPage };
};
