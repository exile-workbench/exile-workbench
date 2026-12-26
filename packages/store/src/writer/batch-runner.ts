// The batch runner (S5 R6, R7): one synchronous BEGIN IMMEDIATE attempt at a time, a refused op leaves with its store-rejected line, a retryable error commits nothing.
import type Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { Appender } from '../archive/appender.ts';
import type { ArchiveRef } from '../archive/types.ts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import { classifyError, type ClassifiedError } from './classify.ts';
import type { SqlOp } from './ops.ts';

const REJECTED_STREAM = 'store-rejected';

type BatchRejection = {
  readonly op: SqlOp;
  readonly error: { readonly code: string; readonly message: string };
  /** The store-rejected line, null when its append failed (failure matrix). */
  readonly ref: ArchiveRef | null;
};

export type BatchOutcome = {
  readonly committed: readonly SqlOp[];
  readonly rejected: readonly BatchRejection[];
  readonly retryable: { readonly code: string; readonly detail: string } | null;
};

export type BatchRunnerDeps = {
  readonly db: Database.Database;
  readonly appender: Appender;
  readonly clocks: StoreClocks;
  readonly logger: StoreLogger;
  /** The spec's fake database: a non-null code makes attempt `n` (from 1) throw it before any op runs. */
  readonly fault?: (attempt: number) => string | null;
  /** S9 R30: true runs a lone putDurable op under `synchronous = FULL`. Absent = false. */
  readonly durableFull?: () => boolean;
  /** S9 AC46's fake COMMIT: a non-null code makes attempt `n` (from 1) throw it right before its COMMIT. */
  readonly commitFault?: (attempt: number) => string | null;
};

export type BatchRunner = {
  readonly run: (ops: readonly SqlOp[]) => Promise<BatchOutcome>;
};

type AttemptFailure = { readonly failed: SqlOp | null; readonly error: ClassifiedError };
type Attempt = Result<null, AttemptFailure>;

const refused = (failed: SqlOp | null, error: unknown): Attempt => ({
  ok: false,
  error: { failed, error: classifyError(error) },
});

const faultError = (code: string): Error =>
  Object.assign(new Error(`fault: ${code}`), { code }) satisfies Error & { code: string };

/** One transaction, synchronous from BEGIN to COMMIT or ROLLBACK (R6). */
const transact = (deps: BatchRunnerDeps, ops: readonly SqlOp[], attempt: number): Attempt => {
  const { db } = deps;
  let current: SqlOp | null = null;
  try {
    db.exec('BEGIN IMMEDIATE');
    const code = deps.fault?.(attempt) ?? null;
    if (code !== null) {
      throw faultError(code);
    }
    for (const op of ops) {
      current = op;
      op.run(db);
    }
    current = null;
    const commitCode = deps.commitFault?.(attempt) ?? null;
    if (commitCode !== null) {
      throw faultError(commitCode);
    }
    db.exec('COMMIT');
    return { ok: true, value: null };
  } catch (error) {
    // SQLite may have rolled back on its own (SQLITE_FULL, SQLITE_IOERR).
    if (db.inTransaction) {
      db.exec('ROLLBACK');
    }
    current?.onFirstFailure?.(error);
    return refused(current, error);
  }
};

/**
 * NORMAL set back after a FULL attempt. SQLite refuses the change inside a transaction, so a connection still in one
 * keeps FULL and the attempt's own error stays the answer: a failed restore never masks the first error.
 */
const restoreNormal = (db: Database.Database, first: { readonly error: unknown } | null): void => {
  if (db.inTransaction) {
    return;
  }
  try {
    db.exec('PRAGMA synchronous = NORMAL');
  } catch (error) {
    if (first === null) {
      throw error;
    }
  }
};

/** S9 R30: a lone putDurable op under FULL while the setting is on, NORMAL set back however it ended. */
const attemptOnce = (deps: BatchRunnerDeps, ops: readonly SqlOp[], attempt: number): Attempt => {
  const full = ops.length === 1 && ops[0]?.durable === true && (deps.durableFull?.() ?? false);
  if (!full) {
    return transact(deps, ops, attempt);
  }
  let answer: Attempt;
  try {
    deps.db.exec('PRAGMA synchronous = FULL');
    answer = transact(deps, ops, attempt);
  } catch (error) {
    restoreNormal(deps.db, { error });
    throw error;
  }
  restoreNormal(deps.db, null);
  return answer;
};

const never = (): AbortSignal => new AbortController().signal;

export const createBatchRunner = (deps: BatchRunnerDeps): BatchRunner => {
  const { appender, clocks, logger } = deps;

  const reject = async (op: SqlOp, error: ClassifiedError): Promise<BatchRejection> => {
    const line = JSON.stringify({
      v: 1,
      ts: clocks.nowMs(),
      op: op.kind,
      error: { code: error.code, message: error.message },
      row: op.row,
    });
    const appended = await appender.append(REJECTED_STREAM, line, never());
    const ref = appended.ok ? appended.value : null;
    if (appended.ok) {
      logger.warn({ op: op.kind, code: error.code, ref }, 'store op rejected');
    } else {
      logger.error(
        { op: op.kind, code: error.code, detail: appended.error.detail },
        'store op rejected, its store-rejected line was not written',
      );
    }
    return { op, error: { code: error.code, message: error.message }, ref };
  };

  return {
    run: async (ops) => {
      let pending = [...ops];
      const rejected: BatchRejection[] = [];
      for (let attempt = 1; ; attempt += 1) {
        const result = attemptOnce(deps, pending, attempt);
        if (result.ok) {
          return { committed: pending, rejected, retryable: null };
        }
        const { failed, error } = result.error;
        // An op's own error outside R7's retry codes is deterministic: retrying it would wedge every write.
        if (failed !== null && (error.class === 'reject' || !error.known)) {
          // The line is written before the batch retries without the op (failure matrix).
          rejected.push(await reject(failed, error));
          pending = pending.filter((op) => op !== failed);
          continue;
        }
        const detail = error.message;
        logger.warn(
          { code: error.code, known: error.known, ops: pending.length, detail },
          'store batch failed, kept for retry',
        );
        return { committed: [], rejected, retryable: { code: error.code, detail } };
      }
    },
  };
};
