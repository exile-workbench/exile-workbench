// The stash store (S29 R9, R10, R15): each write submits one op and answers at its commit, each read runs on the read
// connection and answers Err(store.read) on any failure, never an empty answer (S5 R14).
import type Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { StoreReadError, StoreWriteError } from '../errors.ts';
import type { SqlOp } from '../writer/ops.ts';
import type { Writer } from '../writer/writer.ts';
import { tabItemsOp } from './items.ts';
import { itemsPage, newestComplete, snapshotsPage } from './reads.ts';
import { heldSnapshots, itemsPruned, pruneItemsOp } from './retention.ts';
import { closeInterruptedOp, closeSnapshotOp, openSnapshotOp } from './snapshots.ts';
import { setTrackedOp, tabsOf, upsertTabsOp } from './tabs.ts';
import type { StashStore } from './types.ts';

export type StashStoreDeps = {
  readonly writer: Pick<Writer, 'submit'>;
  /** Sees committed rows only (the read-only connection in the daemon). */
  readonly readDb: Database.Database;
  /** S5 R25: times each read. */
  readonly timed: <T>(name: string, read: () => T) => T;
};

const DONE: Result<void, never> = { ok: true, value: undefined } as const;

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

const submitted = async <T>(
  writer: StashStoreDeps['writer'],
  op: SqlOp & { readonly result: () => T },
): Promise<Result<T, StoreWriteError>> => {
  const result = await writer.submit(op);
  return result.ok ? { ok: true, value: op.result() } : result;
};

const writesOf = (
  writer: StashStoreDeps['writer'],
): Pick<
  StashStore,
  | 'upsertTabs'
  | 'setTracked'
  | 'openSnapshot'
  | 'writeTabItems'
  | 'closeSnapshot'
  | 'closeInterrupted'
  | 'pruneItems'
> => ({
  upsertTabs: async (league, tabs, nowMs) => {
    if (tabs.length === 0) {
      return DONE;
    }
    const result = await writer.submit(upsertTabsOp(league, tabs, nowMs));
    return result.ok ? DONE : result;
  },
  setTracked: async (league, id, tracked) => {
    const result = await submitted(writer, setTrackedOp({ league, id, tracked }));
    if (!result.ok) {
      return result;
    }
    return result.value === 'not-found'
      ? { ok: false, error: 'not-found' }
      : { ok: true, value: result.value };
  },
  openSnapshot: async (league, nowMs) => submitted(writer, openSnapshotOp(league, nowMs)),
  writeTabItems: async (snapshotId, tabId, items) => {
    if (items.length === 0) {
      return DONE;
    }
    const result = await writer.submit(tabItemsOp(snapshotId, tabId, items));
    return result.ok ? DONE : result;
  },
  closeSnapshot: async (id, close) => {
    const result = await submitted(writer, closeSnapshotOp(id, close));
    if (!result.ok) {
      return result;
    }
    return result.value === 'closed'
      ? { ok: true, value: 'closed' }
      : { ok: false, error: 'already-closed' };
  },
  closeInterrupted: async (nowMs) => submitted(writer, closeInterruptedOp(nowMs)),
  pruneItems: async (snapshotId, nowMs, limit) =>
    submitted(writer, pruneItemsOp(snapshotId, nowMs, limit)),
});

export const createStashStore = ({ writer, readDb, timed }: StashStoreDeps): StashStore => ({
  ...writesOf(writer),
  tabs: (league) => timed('stash.tabs', () => attempt(() => tabsOf(readDb, league))),
  snapshots: (league, before, limit) =>
    timed('stash.snapshots', () => attempt(() => snapshotsPage(readDb, { league, before, limit }))),
  items: (snapshotId, after, limit) =>
    timed('stash.items', () => attempt(() => itemsPage(readDb, { snapshotId, after, limit }))),
  newestComplete: (league) =>
    timed('stash.newestComplete', () => attempt(() => newestComplete(readDb, league))),
  heldSnapshots: () => timed('stash.heldSnapshots', () => attempt(() => heldSnapshots(readDb))),
  itemsPruned: (snapshotId) =>
    timed('stash.itemsPruned', () => attempt(() => itemsPruned(readDb, snapshotId))),
});
