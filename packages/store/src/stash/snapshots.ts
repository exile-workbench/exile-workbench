// The stash_snapshots ops (S29 R10): a walk opens one row and closes it exactly once, a row left open by a crash closes `interrupted`.
import type { CompiledQuery } from 'kysely';
import type { LeagueId } from '@exile-workbench/contracts';
import type { SqlOp } from '../writer/ops.ts';
import { OP_OVERHEAD_BYTES, runOf, stashDb } from './tabs.ts';
import type { SnapshotClose } from './types.ts';

const openQuery = (league: string, nowMs: number): CompiledQuery =>
  stashDb().insertInto('stash_snapshots').values({ league, taken_at_ms: nowMs }).compile();

/** The op and, after it ran, the snapshot's id. */
export const openSnapshotOp = (
  league: LeagueId,
  nowMs: number,
): SqlOp & { readonly result: () => number } => {
  const state = { id: 0 };
  return {
    kind: 'stash_snapshots.open',
    bytes: OP_OVERHEAD_BYTES,
    row: { league, takenAtMs: nowMs },
    run: (db) => {
      state.id = Number(runOf(db, openQuery(league, nowMs)).lastInsertRowid);
    },
    result: () => state.id,
  };
};

// The guard on closed_at_ms is R10's exactly once: a second close changes no row.
const closeQuery = (id: number, close: SnapshotClose): CompiledQuery =>
  stashDb()
    .updateTable('stash_snapshots')
    .set({
      complete: Number(close.complete),
      total_chaos: close.complete ? close.totalChaos : null,
      divine_chaos: close.complete ? close.divineChaos : null,
      priced_items: close.complete ? (close.itemCounts?.priced ?? null) : null,
      total_items: close.complete ? (close.itemCounts?.total ?? null) : null,
      pass_at_ms: close.passAtMs,
      tabs_walked: close.tabsWalked,
      error: close.complete ? null : close.error,
      closed_at_ms: close.closedAtMs,
    })
    .where('id', '=', id)
    .where('closed_at_ms', 'is', null)
    .compile();

/** The op and, after it ran, whether this call closed the row. */
export const closeSnapshotOp = (
  id: number,
  close: SnapshotClose,
): SqlOp & { readonly result: () => 'closed' | 'already-closed' } => {
  const state = { changes: 0 };
  return {
    kind: 'stash_snapshots.close',
    bytes: OP_OVERHEAD_BYTES + (close.complete ? 0 : Buffer.byteLength(close.error, 'utf8')),
    row: { id, complete: close.complete },
    run: (db) => {
      state.changes = runOf(db, closeQuery(id, close)).changes;
    },
    result: () => (state.changes > 0 ? 'closed' : 'already-closed'),
  };
};

const interruptedQuery = (nowMs: number): CompiledQuery =>
  stashDb()
    .updateTable('stash_snapshots')
    .set({ complete: 0, error: 'interrupted', closed_at_ms: nowMs })
    .where('closed_at_ms', 'is', null)
    .compile();

/** R10: every open snapshot, whatever its league; after it ran, how many it closed. */
export const closeInterruptedOp = (nowMs: number): SqlOp & { readonly result: () => number } => {
  const state = { changes: 0 };
  return {
    kind: 'stash_snapshots.interrupted',
    bytes: OP_OVERHEAD_BYTES,
    row: { closedAtMs: nowMs },
    run: (db) => {
      state.changes = runOf(db, interruptedQuery(nowMs)).changes;
    },
    result: () => state.changes,
  };
};
