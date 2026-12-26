// The shop-watch store (S12a R17, R22, R26): recordPoll submits one poll op and answers at its commit, each read runs
// on the read connection and answers Err(store.read) on any failure, never an empty answer (S5 R14).
import type Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { StoreClocks } from '../deps.ts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';
import type { Writer } from '../writer/writer.ts';
import {
  pollOp,
  readJudgeInputs,
  readListings,
  readNewestAsks,
  readNewestPolls,
} from './queries.ts';
import type { RecordedPoll, ShopWatchStore } from './types.ts';

export type ShopWatchDeps = {
  readonly writer: Pick<Writer, 'submit'>;
  /** Sees committed rows only (the read-only connection in the daemon). */
  readonly readDb: Database.Database;
  readonly clocks: StoreClocks;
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

export const createShopWatchStore = (deps: ShopWatchDeps): ShopWatchStore => {
  const { writer, readDb } = deps;
  const timed = deps.timed ?? untimed;

  const recordPoll: ShopWatchStore['recordPoll'] = async (
    write,
  ): Promise<Result<RecordedPoll, StoreWriteError>> => {
    const op = pollOp(write);
    const result = await writer.submit(op);
    if (!result.ok) {
      return result;
    }
    const pollId = op.pollId();
    if (pollId === null) {
      return { ok: false, error: { code: 'store.write', detail: 'shop_polls row id unknown' } };
    }
    return { ok: true, value: { pollId, relisted: op.relisted() } };
  };

  return {
    recordPoll,
    newestPolls: (league, account, n) =>
      timed('shopWatch.newestPolls', () =>
        attempt(() => readNewestPolls(readDb, { league, account, n })),
      ),
    listings: (league, account, o) =>
      timed('shopWatch.listings', () =>
        attempt(() => readListings(readDb, { league, account, gone: o.gone })),
      ),
    newestAsks: (league, ids) =>
      timed('shopWatch.newestAsks', () => attempt(() => readNewestAsks(readDb, league, ids))),
    judgeInputs: (league, account) =>
      timed('shopWatch.judgeInputs', () => attempt(() => readJudgeInputs(readDb, league, account))),
  };
};
