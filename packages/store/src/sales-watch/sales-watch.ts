// The sales-watch store (S12c R10, R14, R15, R18): record submits one ledger op and answers at its commit, each read
// runs on the read connection and answers Err(store.read) on any failure, never an empty answer (S5 R14).
// Neither table is a DERIVERS entry in M2 (E-S12c-15): the backup is the only copy.
import type Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import type { StoreReadError } from '../errors.ts';
import type { Writer } from '../writer/writer.ts';
import { salesOp } from './ledger.ts';
import { newestStamps, salesPage } from './reads.ts';
import type { SalesWatchStore } from './types.ts';

export type SalesWatchDeps = {
  readonly writer: Pick<Writer, 'submit'>;
  /** Sees committed rows only (the read-only connection in the daemon). */
  readonly readDb: Database.Database;
  readonly clocks: StoreClocks;
  readonly logger?: StoreLogger;
  /** S5 R25: times each read. Untimed when absent. */
  readonly timed?: <T>(name: string, read: () => T) => T;
};

const untimed = <T>(_name: string, read: () => T): T => read();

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

export const createSalesWatchStore = (deps: SalesWatchDeps): SalesWatchStore => {
  const { writer, readDb } = deps;
  const timed = deps.timed ?? untimed;
  return {
    record: async (write) => {
      const op = salesOp(write);
      const result = await writer.submit(op);
      return result.ok ? { ok: true, value: op.result() } : result;
    },
    newestStamps: (league, ids) =>
      timed('salesWatch.newestStamps', () => attempt(() => newestStamps(readDb, league, ids))),
    salesPage: (league, before, limit) =>
      timed('salesWatch.salesPage', () =>
        attempt(() => salesPage(readDb, { league, before, limit })),
      ),
  };
};
