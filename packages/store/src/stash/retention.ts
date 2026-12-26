// The stash retention statements (S29 R16): the snapshots holding items, the batched item delete with its mark, and whether a snapshot is marked.
import type Database from 'better-sqlite3';
import { sql, type CompiledQuery } from 'kysely';
import { z } from 'zod';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import type { SqlOp } from '../writer/ops.ts';
import { allOf, OP_OVERHEAD_BYTES, runOf, stashDb } from './tabs.ts';
import type { HeldSnapshot } from './types.ts';

/** One page of held snapshot ids (TS-DATA-15): about 1,000 for the 7-day window plus 365 per league and year kept. */
const HELD_PAGE = 1000;

/**
 * The next `limit` snapshot ids above `after` that hold items, one key probe each: neither the items nor the headers
 * kept for good are scanned. An open snapshot comes back with `closed` 0, so a page's length tells whether more follow.
 */
export const heldQuery = (after: number, limit: number): CompiledQuery =>
  sql`WITH RECURSIVE held(id, n) AS (
    SELECT (SELECT min(snapshot_id) FROM stash_snapshot_items WHERE snapshot_id > ${after}), 1
    UNION ALL
    SELECT (SELECT min(i.snapshot_id) FROM stash_snapshot_items AS i WHERE i.snapshot_id > held.id), held.n + 1 FROM held WHERE held.id IS NOT NULL AND held.n < ${limit}
  )
  SELECT s.id, s.league, s.taken_at_ms, s.complete, s.closed_at_ms IS NOT NULL AS closed, p.snapshot_id IS NOT NULL AS pruning
  FROM held
  CROSS JOIN stash_snapshots AS s ON s.id = held.id
  LEFT JOIN stash_item_prunes AS p ON p.snapshot_id = s.id
  ORDER BY s.id
  LIMIT ${limit}`.compile(stashDb());

const HeldRowsSchema = z.array(
  z.object({
    id: z.number(),
    league: LeagueIdSchema,
    taken_at_ms: z.number(),
    // Null while the snapshot is open: the page carries open ones too, filtered after.
    complete: z.number().nullable(),
    closed: z.number(),
    pruning: z.number(),
  }),
);

type HeldRow = z.infer<typeof HeldRowsSchema>[number];

const pagesOf = (db: Database.Database, page: number): HeldRow[] => {
  const rows: HeldRow[] = [];
  for (let after = 0; ;) {
    const next = HeldRowsSchema.parse(allOf(db, heldQuery(after, page)));
    rows.push(...next);
    const last = next.at(-1);
    if (next.length < page || last === undefined) {
      return rows;
    }
    after = last.id;
  }
};

/** The closed snapshots holding items, by id, read a bounded page at a time. */
export const heldSnapshots = (db: Database.Database, page: number = HELD_PAGE): HeldSnapshot[] =>
  pagesOf(db, page)
    .filter((row) => row.closed === 1)
    .map((row) => ({
      id: row.id,
      league: row.league,
      takenAtMs: row.taken_at_ms,
      complete: row.complete === 1,
      pruning: row.pruning === 1,
    }));

export const prunedQuery = (id: number): CompiledQuery =>
  stashDb()
    .selectFrom('stash_item_prunes')
    .select('snapshot_id')
    .where('snapshot_id', '=', id)
    .compile();

export const itemsPruned = (db: Database.Database, id: number): boolean =>
  allOf(db, prunedQuery(id)).length > 0;

// An open walk is never marked, so its items are never deleted.
export const markQuery = (id: number, nowMs: number): CompiledQuery =>
  stashDb()
    .insertInto('stash_item_prunes')
    .columns(['snapshot_id', 'pruned_at_ms'])
    .expression(
      sql`SELECT s.id, ${nowMs} FROM stash_snapshots AS s WHERE s.id = ${id} AND s.closed_at_ms IS NOT NULL`,
    )
    .onConflict((oc) => oc.doNothing())
    .compile();

/** At most `limit` of a marked snapshot's items, found by key: a batch never scans the table. */
export const deleteQuery = (id: number, limit: number): CompiledQuery =>
  stashDb()
    .deleteFrom('stash_snapshot_items')
    .where('snapshot_id', '=', id)
    .where(
      sql<boolean>`(tab_id, item_id) IN (SELECT i.tab_id, i.item_id FROM stash_snapshot_items AS i WHERE i.snapshot_id = ${id} AND EXISTS (SELECT 1 FROM stash_item_prunes AS p WHERE p.snapshot_id = ${id}) ORDER BY i.tab_id, i.item_id LIMIT ${limit})`,
    )
    .compile();

/** The mark and at most `limit` of the snapshot's items in one transaction; after it ran, how many it deleted. */
export const pruneItemsOp = (
  id: number,
  nowMs: number,
  limit: number,
): SqlOp & { readonly result: () => number } => {
  const state = { deleted: 0 };
  return {
    kind: 'stash_snapshot_items.prune',
    bytes: OP_OVERHEAD_BYTES,
    row: { id, limit },
    run: (db) => {
      runOf(db, markQuery(id, nowMs));
      state.deleted = runOf(db, deleteQuery(id, limit)).changes;
    },
    result: () => state.deleted,
  };
};
