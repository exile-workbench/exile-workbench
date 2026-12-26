// The scanner store (S29 R2, R4, R5): record submits one op and answers at its commit, each read runs on the read
// connection and answers Err(store.read) on any failure, never an empty answer (S5 R14).
import type Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { StoreReadError } from '../errors.ts';
import type { Writer } from '../writer/writer.ts';
import { pickQueries } from './pick.ts';
import { vanishes } from './reads.ts';
import { scanRunOp } from './record.ts';
import type { ScannerStore } from './types.ts';

export type ScannerDeps = {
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

const attempt = <T>(read: () => T): Result<T, StoreReadError> => {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return readError(error);
  }
};

export const createScannerStore = ({ writer, readDb, timed }: ScannerDeps): ScannerStore => ({
  pick: (input) => timed('scanner.pick', () => attempt(() => pickQueries(readDb, input))),
  record: async (run) => {
    const op = scanRunOp(run);
    const result = await writer.submit(op);
    return result.ok ? { ok: true, value: op.result() } : result;
  },
  vanishes: (league, sinceMs) =>
    timed('scanner.vanishes', () => attempt(() => vanishes(readDb, league, sinceMs))),
});
