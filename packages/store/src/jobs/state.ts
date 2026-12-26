// job_state writes and reads (S10 R16, AC16b): one upsert per put through the writer's batched path, a get on the read connection. This module holds the jobs module's only UPDATE (an upsert, X49).
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
} from 'kysely';
import { z } from 'zod';
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import type { StoreReadError } from '../errors.ts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { Writer } from '../writer/writer.ts';

/** The jobs module's tables (S5 R5): every query here compiles only against them. */
type JobsDb = Pick<DB, ModuleTables['jobs']>;

export type JobStateDeps = {
  /** Only the batched path: a put never takes the durable one (R16). */
  readonly writer: Pick<Writer, 'submit'>;
  /** The main-thread read connection (S5 R25). */
  readonly readDb: Database.Database;
  /** `nowMs` stamps `updated_at`, read inside the op. */
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  /** S5 R25: times each read. Untimed when absent. */
  readonly timed?: <T>(name: string, read: () => T) => T;
};

export type JobState = {
  /** The stored value of `(job, key)`, `null` when absent, `Err` for any read failure. */
  readonly get: (job: string, key: string) => Result<string | null, StoreReadError>;
  /** Queues one upsert of `(job, key)`. A refused write is logged, never thrown. The key is taken as given. */
  readonly put: (job: string, key: string, value: string) => void;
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

const SELECT_VALUE = jobsDb()
  .selectFrom('job_state')
  .select('value')
  .where('job', '=', '')
  .where('key', '=', '')
  .compile().sql;

const ValueRowSchema = z.object({ value: z.string() });

type StateRow = { readonly job: string; readonly key: string; readonly value: string };

const untimed = <T>(_name: string, read: () => T): T => read();

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readError = (detail: string): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail },
});

/** Insert, or overwrite value and updated_at of the existing row (X49: the job_state entry sets only these). */
const upsert = (db: Database.Database, row: StateRow, nowMs: number): void => {
  const compiled = jobsDb()
    .insertInto('job_state')
    .values({ job: row.job, key: row.key, value: row.value, updated_at: nowMs })
    .onConflict((oc) =>
      oc.columns(['job', 'key']).doUpdateSet((eb) => ({
        value: eb.ref('excluded.value'),
        updated_at: eb.ref('excluded.updated_at'),
      })),
    )
    .compile();
  db.prepare(compiled.sql).run(...compiled.parameters);
};

const bytesOf = (row: StateRow): number =>
  Buffer.byteLength(row.job, 'utf8') +
  Buffer.byteLength(row.key, 'utf8') +
  Buffer.byteLength(row.value, 'utf8') +
  OP_OVERHEAD_BYTES;

const readValue = (
  readDb: Database.Database,
  job: string,
  key: string,
): Result<string | null, StoreReadError> => {
  let found: unknown;
  try {
    found = readDb.prepare(SELECT_VALUE).get(job, key);
  } catch (error) {
    return readError(messageOf(error));
  }
  if (found === undefined) {
    return { ok: true, value: null };
  }
  const parsed = ValueRowSchema.safeParse(found);
  return parsed.success
    ? { ok: true, value: parsed.data.value }
    : readError(`job_state row unreadable: ${parsed.error.message}`);
};

export const createJobState = (deps: JobStateDeps): JobState => {
  const { writer, readDb, clocks, logger } = deps;
  const timed = deps.timed ?? untimed;

  const put = (job: string, key: string, value: string): void => {
    const row: StateRow = { job, key, value };
    const op: SqlOp = {
      kind: 'job_state',
      bytes: bytesOf(row),
      row,
      run: (db) => {
        upsert(db, row, clocks.nowMs());
      },
    };
    void writer
      .submit(op)
      .then((result) => {
        if (!result.ok) {
          const error = `${result.error.code}: ${result.error.detail}`;
          logger.error({ job, key, error }, 'job state put failed');
        }
      })
      .catch((error: unknown) => {
        logger.error({ job, key, error: messageOf(error) }, 'job state put failed');
      });
  };

  return {
    get: (job, key) => timed('jobs.state', () => readValue(readDb, job, key)),
    put,
  };
};
