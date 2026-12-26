// The state snapshot (S9 R4): one VACUUM INTO on its own read-only connection, the read-write fallback only when that is refused (Q1), the copy left in rollback-journal mode.
// eslint-disable-next-line no-restricted-imports -- R4 refuses an existing dest by a stat and answers the copy's size
import { lstatSync, statSync, unlinkSync } from 'node:fs';
import Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { StoreLogger } from '../deps.ts';

export type SnapshotError = {
  kind: 'snapshot';
  cause: 'source' | 'dest-exists' | 'io' | 'full' | 'aborted';
  detail: string;
};

export type SnapshotOptions = {
  readonly source: string;
  readonly dest: string;
  readonly signal: AbortSignal;
  /** Gets one `snapshot.path` info line naming the path that ran; no logger, no line. */
  readonly logger?: StoreLogger;
};

type SnapshotPath = 'readonly' | 'fallback';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const codeOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : '';

const failure = (cause: SnapshotError['cause'], detail: string): Result<never, SnapshotError> => ({
  ok: false,
  error: { kind: 'snapshot', cause, detail },
});

// R4's error map. `onDest` marks a step that opens or writes `dest`, where a can't-open is an I/O fault.
const mapped = (
  error: unknown,
  step: { readonly onDest: boolean },
): Result<never, SnapshotError> => {
  const code = codeOf(error);
  const detail = messageOf(error);
  if (code === 'SQLITE_FULL') {
    return failure('full', detail);
  }
  if (step.onDest && (code.startsWith('SQLITE_IOERR') || code === 'SQLITE_CANTOPEN')) {
    return failure('io', detail);
  }
  // sqlite.org lang_vacuum: the INTO file "must not previously exist".
  if (step.onDest && detail.includes('output file already exists')) {
    return failure('dest-exists', detail);
  }
  return failure('source', detail);
};

// SQLite answers SQLITE_READONLY* when a read-only connection may not run the statement.
const refusedAsReadonly = (error: unknown): boolean => codeOf(error).startsWith('SQLITE_READONLY');

// R4: `synchronous=FULL` first on the read-only path only, the read-write fallback runs only the statement.
const vacuumInto = (
  db: Database.Database,
  dest: string,
  mode: { readonly readonly: boolean },
): void => {
  if (mode.readonly) {
    db.pragma('synchronous = FULL');
  }
  db.prepare('VACUUM INTO ?').run(dest);
};

type Attempt =
  { readonly ok: true } | { readonly ok: false; readonly error: unknown; readonly onDest: boolean };

const refusedAt = (error: unknown, step: { readonly onDest: boolean }): Attempt => ({
  ok: false,
  error,
  onDest: step.onDest,
});

// One connection on `source`, one statement. A failed open is the source's, a failed statement may be the dest's.
const attempt = (source: string, dest: string, mode: { readonly readonly: boolean }): Attempt => {
  let db: Database.Database;
  try {
    db = new Database(source, { readonly: mode.readonly, fileMustExist: true });
  } catch (error) {
    return refusedAt(error, { onDest: false });
  }
  try {
    vacuumInto(db, dest, mode);
    return { ok: true };
  } catch (error) {
    return refusedAt(error, { onDest: true });
  } finally {
    db.close();
  }
};

type AttemptFn = (source: string, dest: string, mode: { readonly readonly: boolean }) => Attempt;

/**
 * Runs the statement on a read-only connection, or on a read-write one only when that is refused (Q1). The read-only
 * attempt is a parameter: this machine never refuses it, a test does. A refused statement may have created `dest`,
 * which did not exist before: it is removed before the fallback, as the Rust side does.
 */
export const runVacuum = (
  source: string,
  dest: string,
  readOnlyAttempt: AttemptFn = attempt,
): Result<SnapshotPath, SnapshotError> => {
  const first = readOnlyAttempt(source, dest, { readonly: true });
  if (first.ok) {
    return { ok: true, value: 'readonly' };
  }
  if (!refusedAsReadonly(first.error)) {
    return mapped(first.error, first);
  }
  try {
    if (lstatSync(dest, { throwIfNoEntry: false }) !== undefined) {
      unlinkSync(dest);
    }
  } catch (error) {
    return failure('io', messageOf(error));
  }
  const second = attempt(source, dest, { readonly: false });
  return second.ok ? { ok: true, value: 'fallback' } : mapped(second.error, second);
};

// The copy may carry the source's WAL header: rollback-journal mode, so a read-only open creates no -wal or -shm.
const toRollbackJournal = (dest: string): void => {
  const db = new Database(dest, { fileMustExist: true });
  try {
    db.pragma('journal_mode = delete');
  } finally {
    db.close();
  }
};

/** Copies `source` into a new file `dest` as one consistent snapshot. */
export const snapshotStateFile = async (
  options: SnapshotOptions,
): Promise<Result<{ bytes: number }, SnapshotError>> => {
  const { source, dest, signal, logger } = options;
  // The statement is synchronous: the await keeps the seam async for an injected fake (S9 Task 9).
  await Promise.resolve();
  if (signal.aborted) {
    return failure('aborted', 'aborted before the snapshot started');
  }
  if (lstatSync(dest, { throwIfNoEntry: false }) !== undefined) {
    return failure('dest-exists', `${dest} exists`);
  }
  const ran = runVacuum(source, dest);
  if (!ran.ok) {
    return ran;
  }
  try {
    toRollbackJournal(dest);
    logger?.info({ path: ran.value }, 'snapshot.path');
    return { ok: true, value: { bytes: statSync(dest).size } };
  } catch (error) {
    return mapped(error, { onDest: true });
  }
};
