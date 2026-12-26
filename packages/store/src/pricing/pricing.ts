// The pricing store (S5 R13, R15): recordAsk writes one price_checks row per call, cachedAnswer reads the 48 h cache, then the held paid answers.
import type Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks } from '../deps.ts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { Writer } from '../writer/writer.ts';
import { createMemoryHits, type HeldAnswer, type MemoryHits } from './memory-hits.ts';
import {
  insertAskOp,
  queryCached,
  queryChecksByIds,
  type AskRecord,
  type CachedHit,
  type CachedQuery,
  type CheckRow,
} from './queries.ts';

export type PricingDeps = {
  readonly writer: Writer;
  /** Sees committed rows only (the read-only connection in the daemon). */
  readonly readDb: Database.Database;
  readonly clocks: StoreClocks;
  /** R25: times a read made outside the Store's timed reads (the read connection's `timed`). Untimed when absent. */
  readonly timed?: <T>(name: string, read: () => T) => T;
};

const untimed = <T>(_name: string, read: () => T): T => read();

export type Pricing = {
  /** `Ok` at the row's commit, `Err` at the first failed attempt while the op stays queued (R13). */
  readonly recordAsk: (rec: AskRecord) => Promise<Result<{ rowId: number }, StoreWriteError>>;
  /** R14's row first (an `Err` stays an `Err`), then a held paid answer (R15): the newer by `ts`. */
  readonly cachedAnswer: (q: CachedQuery) => Result<CachedHit | null, StoreReadError>;
  /** S12b R4, R12: the rows of the given ids, an unknown id absent. */
  readonly checksByIds: (ids: readonly number[]) => Result<readonly CheckRow[], StoreReadError>;
  /** S12b R12, R14: the row and the tail in one op, `Err` at the first failed attempt as recordAsk, no held answer. */
  readonly recordMarketWatchRun: (
    rec: AskRecord,
    tail: CheckTail,
  ) => Promise<Result<{ rowId: number }, StoreWriteError>>;
};

/** The market-watch store's pass tail, declared here by shape so neither store folder imports the other (D-S12bP-5). */
export type CheckTail = {
  readonly bytes: number;
  readonly run: (db: Database.Database, checkId: number) => void;
};

const lastRowId = (db: Database.Database): number | null => {
  const value: unknown = db.prepare('SELECT last_insert_rowid()').pluck().get();
  if (typeof value === 'bigint') {
    return Number(value);
  }
  return typeof value === 'number' ? value : null;
};

const readError = (error: unknown): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail: error instanceof Error ? error.message : String(error) },
});

const COMMITTED_SQL = `SELECT 1 FROM price_checks
  WHERE id = ? AND ts = ? AND item_hash = ? AND kind = 'run'`;

/** A held answer whose op already settled Err (queued, or refused by R7) leaves at its commit: the read connection sees its row (R15). */
const pruneCommitted = (
  memory: MemoryHits,
  readDb: Database.Database,
): Result<void, StoreReadError> => {
  try {
    const statement = readDb.prepare(COMMITTED_SQL);
    memory.prune((held) => {
      const { rowId } = held.row;
      return rowId !== null && statement.get(rowId, held.ts, held.itemHash) !== undefined;
    });
    return { ok: true, value: undefined };
  } catch (error) {
    return readError(error);
  }
};

type AskOp = { readonly op: SqlOp; readonly inserted: { rowId: number | null } };

/** The insert op, noting the row id its last attempt inserted, on the held answer too. */
const askOpOf = (rec: AskRecord, held: HeldAnswer | null): AskOp => {
  const base = insertAskOp(rec);
  const inserted = held?.row ?? { rowId: null };
  const op: SqlOp = {
    ...base,
    run: (db) => {
      base.run(db);
      inserted.rowId = lastRowId(db);
    },
    // Present so the writer settles this call at the first failed attempt (R13), the answer stays held (R15).
    onFirstFailure: () => undefined,
  };
  return { op, inserted };
};

/** S12b R14: the price_checks insert and the tail with its row id in one op, so they commit or roll back together. */
const recordWithTail = async (
  writer: Writer,
  rec: AskRecord,
  tail: CheckTail,
): Promise<Result<{ rowId: number }, StoreWriteError>> => {
  const base = insertAskOp(rec);
  const inserted: { rowId: number | null } = { rowId: null };
  const op: SqlOp = {
    ...base,
    bytes: base.bytes + tail.bytes,
    run: (db) => {
      base.run(db);
      const rowId = lastRowId(db);
      if (rowId === null) {
        throw new Error('price_checks row id unknown');
      }
      tail.run(db, rowId);
      inserted.rowId = rowId;
    },
    // As recordAsk: the writer settles this call at the first failed attempt while the op stays queued (R13).
    onFirstFailure: () => undefined,
  };
  const result = await writer.submit(op);
  if (!result.ok) {
    return result;
  }
  if (inserted.rowId === null) {
    return { ok: false, error: { code: 'store.write', detail: 'price_checks row id unknown' } };
  }
  return { ok: true, value: { rowId: inserted.rowId } };
};

export const createPricing = (deps: PricingDeps): Pricing => {
  const { writer, readDb, clocks } = deps;
  const timed = deps.timed ?? untimed;
  const memory = createMemoryHits();

  const recordAsk = async (rec: AskRecord): Promise<Result<{ rowId: number }, StoreWriteError>> => {
    if (memory.size() > 0) {
      // Frees the slots of committed answers before the 50 cap drops one. A read error here only delays that.
      timed('pricing.pruneCommitted', () => pruneCommitted(memory, readDb));
    }
    const held = memory.hold(rec);
    const { op, inserted } = askOpOf(rec, held);
    const result = await writer.submit(op);
    // Committed, or never taken by a full queue: nothing waits to be served.
    if (held !== null && (result.ok || result.error.code === 'store.queue_full')) {
      memory.drop(held);
    }
    if (!result.ok) {
      return result;
    }
    if (inserted.rowId === null) {
      return { ok: false, error: { code: 'store.write', detail: 'price_checks row id unknown' } };
    }
    return { ok: true, value: { rowId: inserted.rowId } };
  };

  const cachedAnswer = (q: CachedQuery): Result<CachedHit | null, StoreReadError> => {
    const nowMs = clocks.nowMs();
    const stored = queryCached(readDb, q, nowMs);
    if (!stored.ok) {
      return stored;
    }
    const pruned = pruneCommitted(memory, readDb);
    if (!pruned.ok) {
      return pruned;
    }
    const held = memory.newest(q, nowMs);
    if (held === null || (stored.value !== null && stored.value.ts >= held.ts)) {
      return stored;
    }
    return { ok: true, value: held };
  };

  return {
    recordAsk,
    cachedAnswer,
    checksByIds: (ids) => timed('pricing.checksByIds', () => queryChecksByIds(readDb, ids)),
    recordMarketWatchRun: async (rec, tail) => recordWithTail(writer, rec, tail),
  };
};
