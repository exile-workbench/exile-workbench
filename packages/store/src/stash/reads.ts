// The snapshot reads (S29 R8, R15): the newest complete walk, the snapshots page newest first without items, the items page by its key.
import type Database from 'better-sqlite3';
import { sql, type CompiledQuery } from 'kysely';
import { z } from 'zod';
import type { LeagueId } from '@exile-workbench/contracts';
import { allOf, stashDb } from './tabs.ts';
import type { StashItemCursor, StashItemRow, StashSnapshotRow } from './types.ts';

const SnapshotRowsSchema = z.array(
  z.object({
    id: z.number(),
    taken_at_ms: z.number(),
    closed_at_ms: z.number().nullable(),
    complete: z.number().nullable(),
    total_chaos: z.number().nullable(),
    divine_chaos: z.number().nullable(),
    pass_at_ms: z.number().nullable(),
    tabs_walked: z.number().nullable(),
    error: z.string().nullable(),
    priced_items: z.number().nullable(),
    total_items: z.number().nullable(),
  }),
);

/** TS-MOD-27: both counts or neither, priced never over total: a pair that breaks it is read as no counts, never guessed. */
const countsOf = (priced: number | null, total: number | null) =>
  priced === null || total === null || priced < 0 || priced > total
    ? {}
    : { itemCounts: { priced, total } };

const snapshotsIn = (db: Database.Database, q: CompiledQuery): StashSnapshotRow[] =>
  SnapshotRowsSchema.parse(allOf(db, q)).map((row) => ({
    ...countsOf(row.priced_items, row.total_items),
    id: row.id,
    takenAtMs: row.taken_at_ms,
    closedAtMs: row.closed_at_ms,
    complete: row.complete === null ? null : row.complete === 1,
    totalChaos: row.total_chaos,
    divineChaos: row.divine_chaos,
    passAtMs: row.pass_at_ms,
    tabsWalked: row.tabs_walked,
    error: row.error,
  }));

/** The page key is `(taken_at_ms, id)`, read from the `before` row: two walks of one instant neither repeat nor vanish. */
export const snapshotsQuery = (
  league: string,
  before: number | null,
  limit: number,
): CompiledQuery => {
  const all = stashDb().selectFrom('stash_snapshots').selectAll().where('league', '=', league);
  return (
    before === null
      ? all
      : all.where(
          sql<boolean>`(taken_at_ms, id) < (SELECT b.taken_at_ms, b.id FROM stash_snapshots AS b WHERE b.id = ${before})`,
        )
  )
    .orderBy('taken_at_ms', 'desc')
    .orderBy('id', 'desc')
    .limit(limit)
    .compile();
};

export const snapshotsPage = (
  db: Database.Database,
  page: { readonly league: LeagueId; readonly before: number | null; readonly limit: number },
): StashSnapshotRow[] => snapshotsIn(db, snapshotsQuery(page.league, page.before, page.limit));

export const newestCompleteQuery = (league: string): CompiledQuery =>
  stashDb()
    .selectFrom('stash_snapshots')
    .selectAll()
    .where('league', '=', league)
    .where('complete', '=', 1)
    .orderBy('taken_at_ms', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .compile();

export const newestComplete = (db: Database.Database, league: LeagueId): StashSnapshotRow | null =>
  snapshotsIn(db, newestCompleteQuery(league))[0] ?? null;

export const itemsQuery = (
  snapshotId: number,
  after: StashItemCursor | null,
  limit: number,
): CompiledQuery => {
  const all = stashDb()
    .selectFrom('stash_snapshot_items')
    .selectAll()
    .where('snapshot_id', '=', snapshotId);
  return (
    after === null
      ? all
      : all.where(sql<boolean>`(tab_id, item_id) > (${after.tabId}, ${after.itemId})`)
  )
    .orderBy('tab_id')
    .orderBy('item_id')
    .limit(limit)
    .compile();
};

const ItemRowsSchema = z.array(
  z.object({
    tab_id: z.string(),
    item_id: z.string(),
    type_line: z.string(),
    base_type: z.string(),
    name: z.string(),
    frame_type: z.number(),
    stack_size: z.number().nullable(),
    ilvl: z.number().nullable(),
    unit_chaos: z.number().nullable(),
    match_kind: z.enum(['exact', 'approx', 'none']),
  }),
);

export const itemsPage = (
  db: Database.Database,
  page: {
    readonly snapshotId: number;
    readonly after: StashItemCursor | null;
    readonly limit: number;
  },
): StashItemRow[] =>
  ItemRowsSchema.parse(allOf(db, itemsQuery(page.snapshotId, page.after, page.limit))).map(
    (row) => ({
      tabId: row.tab_id,
      itemId: row.item_id,
      typeLine: row.type_line,
      baseType: row.base_type,
      name: row.name,
      frameType: row.frame_type,
      stackSize: row.stack_size,
      ilvl: row.ilvl,
      unitChaos: row.unit_chaos,
      matchKind: row.match_kind,
    }),
  );
