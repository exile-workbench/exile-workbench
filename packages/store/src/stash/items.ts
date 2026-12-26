// The stash_snapshot_items append (S29 R9): one tab's items as one statement, so all of them commit or none.
import { sql, type CompiledQuery } from 'kysely';
import type { SqlOp } from '../writer/ops.ts';
import { OP_OVERHEAD_BYTES, runOf, stashDb } from './tabs.ts';
import type { StashItemRow } from './types.ts';

const insertQuery = (snapshotId: number, tabId: string, rowsJson: string): CompiledQuery =>
  stashDb()
    .insertInto('stash_snapshot_items')
    .columns([
      'snapshot_id',
      'tab_id',
      'item_id',
      'type_line',
      'base_type',
      'name',
      'frame_type',
      'stack_size',
      'ilvl',
      'unit_chaos',
      'match_kind',
    ])
    .expression(
      sql`SELECT ${snapshotId}, ${tabId}, j.value ->> '$.itemId', j.value ->> '$.typeLine', j.value ->> '$.baseType', j.value ->> '$.name', j.value ->> '$.frameType', j.value ->> '$.stackSize', j.value ->> '$.ilvl', j.value ->> '$.unitChaos', j.value ->> '$.matchKind' FROM json_each(${rowsJson}) AS j`,
    )
    .compile();

export const tabItemsOp = (
  snapshotId: number,
  tabId: string,
  items: readonly Omit<StashItemRow, 'tabId'>[],
): SqlOp => {
  const rowsJson = JSON.stringify(items);
  return {
    kind: 'stash_snapshot_items',
    bytes: Buffer.byteLength(rowsJson, 'utf8') + OP_OVERHEAD_BYTES,
    row: { snapshotId, tabId, items: items.length },
    run: (db) => {
      runOf(db, insertQuery(snapshotId, tabId, rowsJson));
    },
  };
};
