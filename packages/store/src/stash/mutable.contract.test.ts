// @layer unit. S29 R13, AC10: the two mutable stash tables with exactly their columns, the folder map, the append-only tables refused by the statement guard.
import { describe, expect, it } from 'vitest';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import { MUTABLE_TABLES, STORE_FOLDER_MODULES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { StatementRefused } from '../writer/statement-guard.ts';

const entryOf = (table: string): unknown => {
  const entry = MUTABLE_TABLES.find((row) => row.table === table);
  return { columns: entry?.set.map((cell) => cell.column), delete: entry?.delete };
};

const refusedBy = (run: () => unknown): boolean => {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof StatementRefused;
  }
};

describe('S29 mutable tables', () => {
  it('stash_tabs lists name, type, tab_index, colour, tracked and last_seen_at_ms, stash_snapshots lists complete, total_chaos, divine_chaos, pass_at_ms, tabs_walked, error, closed_at_ms, priced_items and total_items, both with delete false, STORE_FOLDER_MODULES maps stash to stash and scanner to scanner, and an UPDATE of stash_snapshot_items, scan_runs or scan_vanishes is refused by the statement guard', () => {
    expect(entryOf('stash_tabs')).toEqual({
      columns: ['name', 'type', 'tab_index', 'colour', 'tracked', 'last_seen_at_ms'],
      delete: false,
    });
    expect(entryOf('stash_snapshots')).toEqual({
      columns: [
        'complete',
        'total_chaos',
        'divine_chaos',
        'pass_at_ms',
        'tabs_walked',
        'error',
        'closed_at_ms',
        'priced_items',
        'total_items',
      ],
      delete: false,
    });
    expect(STORE_FOLDER_MODULES['stash']).toBe('stash');
    expect(STORE_FOLDER_MODULES['scanner']).toBe('scanner');

    const db = guardWriterDb(fullSchemaDb(), MUTABLE_TABLES);
    const refused = [
      'UPDATE "stash_snapshot_items" SET "unit_chaos" = ?',
      'UPDATE "scan_runs" SET "complete" = ?',
      'UPDATE "scan_vanishes" SET "last_seen_at_ms" = ?',
      'UPDATE "stash_tabs" SET "first_seen_at_ms" = ?',
      'DELETE FROM "stash_snapshots"',
    ].map((sql) => refusedBy(() => db.prepare(sql)));
    expect(refused).toEqual([true, true, true, true, true]);
    expect(refusedBy(() => db.prepare('UPDATE "stash_tabs" SET "tracked" = ?'))).toBe(false);
    db.close();
  });
});
