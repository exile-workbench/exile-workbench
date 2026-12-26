// The jobs module's store adapter (S10 R10, R12, R16, R21): JobsStore as the registry's history and state ports and the runs page, rows mapped between the job_runs columns and the contracts JobRunRow.
import { JobRunRowSchema, type JobRunRow, type Result } from '@exile-workbench/contracts';
import type {
  JobRunInsert,
  JobRunRecord,
  JobsStore,
  StoreReadError,
  StoreWriteError,
} from '@exile-workbench/store';
import type { JobRunDraft, JobStatePort } from '@exile-workbench/workers';

/** The registry's `job_runs` port (R10, R12, R20): rows read carry their id, an append answers the new id. */
type JobsHistory = {
  readonly newest: (job: string, n: number) => Result<readonly JobRunRow[], StoreReadError>;
  readonly newestChanged: (job: string) => Result<JobRunRow | null, StoreReadError>;
  readonly append: (row: JobRunDraft) => Promise<Result<{ readonly id: number }, StoreWriteError>>;
};

/** One page of a job's runs, newest first by id (R21). */
type JobRunsPage = (
  job: string,
  page: { readonly limit: number; readonly before?: number },
) => Result<readonly JobRunRow[], StoreReadError>;

export type JobsStoreAdapter = {
  readonly history: JobsHistory;
  readonly state: JobStatePort;
  readonly runsPage: JobRunsPage;
};

const toInsert = (row: JobRunDraft): JobRunInsert => ({
  job: row.job,
  game: row.game,
  trigger: row.trigger,
  pid: row.pid,
  started_at: row.startedAt,
  ended_at: row.endedAt,
  outcome: row.outcome,
  exit_code: row.exitCode,
  stopped_by: row.stoppedBy,
  error: row.error,
  progress_n: row.progress?.n ?? null,
  progress_m: row.progress?.m ?? null,
  log_tail: row.logTail,
});

// A half-set pair (only n or only m) is no valid progress line: read as none, the row stays readable.
const progressOf = (record: JobRunRecord): JobRunRow['progress'] =>
  record.progress_n === null || record.progress_m === null
    ? null
    : { n: record.progress_n, m: record.progress_m };

/** A stored record as the contracts row: snake_case to camelCase, the text columns checked against their words. */
const toRow = (record: JobRunRecord): Result<JobRunRow, StoreReadError> => {
  const parsed = JobRunRowSchema.safeParse({
    id: record.id,
    job: record.job,
    game: record.game,
    trigger: record.trigger,
    pid: record.pid,
    startedAt: record.started_at,
    endedAt: record.ended_at,
    outcome: record.outcome,
    exitCode: record.exit_code,
    stoppedBy: record.stopped_by,
    error: record.error,
    progress: progressOf(record),
    logTail: record.log_tail,
  });
  return parsed.success
    ? { ok: true, value: parsed.data }
    : {
        ok: false,
        error: {
          code: 'store.read',
          detail: `job_runs row ${String(record.id)} unreadable: ${parsed.error.message}`,
        },
      };
};

const toRows = (
  read: Result<readonly JobRunRecord[], StoreReadError>,
): Result<readonly JobRunRow[], StoreReadError> => {
  if (!read.ok) {
    return read;
  }
  const rows: JobRunRow[] = [];
  for (const record of read.value) {
    const row = toRow(record);
    if (!row.ok) {
      return row;
    }
    rows.push(row.value);
  }
  return { ok: true, value: rows };
};

export const createJobsStoreAdapter = (store: JobsStore): JobsStoreAdapter => ({
  history: {
    newest: (job, n) => toRows(store.newestRuns(job, n)),
    newestChanged: (job) => {
      const read = store.newestChanged(job);
      if (!read.ok) {
        return read;
      }
      return read.value === null ? { ok: true, value: null } : toRow(read.value);
    },
    append: async (row) => store.insertRun(toInsert(row)),
  },
  state: { get: store.getState, put: store.putState },
  runsPage: (job, page) => toRows(store.runsPage(job, page)),
});
