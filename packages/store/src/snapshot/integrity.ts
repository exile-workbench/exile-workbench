// The integrity check of a copy (S9 R5): its own read-only connection, one PRAGMA integrity_check, exempt from S5 R25's long-read mark.
import Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';

/** At most the first 20 answer lines of a failed check. */
export type IntegrityError = { kind: 'integrity'; lines: readonly string[] };

const MAX_LINES = 20;

const lineOf = (row: unknown): string =>
  typeof row === 'object' && row !== null ? Object.values(row).map(String).join(' ') : String(row);

const failed = (lines: readonly string[]): Result<never, IntegrityError> => ({
  ok: false,
  error: { kind: 'integrity', lines: lines.slice(0, MAX_LINES) },
});

/** `Ok` only when SQLite answers exactly one row `ok`, else `Err` with at most the first 20 lines. */
export const checkIntegrity = async (path: string): Promise<Result<true, IntegrityError>> => {
  // The check is synchronous: the await keeps the seam async for an injected fake (S9 Task 9).
  await Promise.resolve();
  let db: Database.Database | null = null;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
    const rows: unknown = db.pragma('integrity_check', { simple: false });
    const lines = (Array.isArray(rows) ? rows : []).map(lineOf);
    return lines.length === 1 && lines[0] === 'ok' ? { ok: true, value: true } : failed(lines);
  } catch (error) {
    return failed([error instanceof Error ? error.message : String(error)]);
  } finally {
    db?.close();
  }
};
