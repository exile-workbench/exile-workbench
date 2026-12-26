// @layer unit. S36 R7, R8, R9, AC7, AC9: the old stash tabs by their key, a snapshot's total and items, and the page op's one transaction per snapshot.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { exportPgDb } from '../../testing/export-pg-schema.ts';
import { importPageOp, type ImportPage } from './import-op.ts';
import { mapStashSnapshotPage, snapshotTotal } from './map-stash.ts';
import type { ExportLine, OldRow } from './types.ts';

const NOW = Date.UTC(2026, 10, 1, 12, 0, 0);

const lineOf = (table: string, i: number, row: OldRow): ExportLine => ({
  row,
  ref: { file: `export-pg/${table}/2026-11-01.jsonl`, offset: i * 100, length: 90 },
});

const tab = (id: string, over: Readonly<Record<string, OldRow[string]>> = {}): OldRow => ({
  id,
  league: 'Standard',
  name: `Tab ${id}`,
  type: 'CurrencyStash',
  tab_index: 0,
  colour: '1,2,3',
  tracked: true,
  first_seen_ms: 10,
  last_seen_ms: 20,
  ...over,
});

const snapshot = (id: number, over: Readonly<Record<string, OldRow[string]>> = {}): OldRow => ({
  id,
  league: 'Standard',
  taken_at_ms: 1_000 * id,
  complete: true,
  total_chaos: 100,
  divine_chaos: 150,
  tabs_walked: 2,
  error: null,
  closed_ms: 1_000 * id + 1,
  hidden_at_ms: null,
  ...over,
});

const item = (
  snapshotId: number,
  n: number,
  over: Readonly<Record<string, OldRow[string]>> = {},
): OldRow => ({
  snapshot_id: snapshotId,
  tab_id: 'tab-a',
  item_id: `i${String(n)}`,
  type_line: 'Chaos Orb',
  base_type: 'Chaos Orb',
  name: '',
  frame_type: 5,
  stack_size: 1,
  ilvl: 0,
  unit_chaos: 1,
  match_kind: 'exact',
  excluded_at: null,
  ...over,
});

const runOp = (
  db: Database.Database,
  page: ImportPage,
): ReturnType<ReturnType<typeof importPageOp>['report']> => {
  const op = importPageOp(page);
  db.transaction(() => {
    op.run(db);
  })();
  return op.report();
};

const tabsPage = (rows: readonly OldRow[]): ImportPage => ({
  table: 'stash_tabs',
  target: 'stash_tabs',
  game: 'poe1',
  lines: rows.map((row, i) => lineOf('stash_tabs', i, row)),
  ownKeys: new Set(),
  watermark: null,
  exportedAt: NOW,
  nowMs: NOW,
});

const snapshotsPage = (
  rows: readonly OldRow[],
  items: readonly OldRow[],
  expired: ReadonlySet<number> = new Set(),
): ImportPage => ({
  table: 'stash_snapshots',
  target: 'stash_snapshots',
  game: 'poe1',
  lines: rows.map((row, i) => lineOf('stash_snapshots', i, row)),
  ownKeys: new Set(),
  watermark: null,
  exportedAt: NOW,
  nowMs: NOW,
  stash: { items, expired, startedAt: NOW },
});

const tracked = (db: Database.Database): unknown =>
  db.prepare('SELECT id, tracked FROM stash_tabs ORDER BY id').all();

const count = (db: Database.Database, table: string): number =>
  z.number().parse(db.prepare(`SELECT count(*) FROM "${table}"`).pluck().get());

describe('stash tabs', () => {
  it('a held tab keeps tracked 0, a new tab is inserted, a second run changes none', () => {
    const db = exportPgDb();
    db.prepare(
      "INSERT INTO stash_tabs (league, id, name, type, tab_index, colour, tracked, first_seen_at_ms, last_seen_at_ms) VALUES ('Standard', 'held', 'Held', 'CurrencyStash', 0, NULL, 0, 1, 2)",
    ).run();
    const rows = [tab('held'), tab('new', { tracked: false })];
    expect(runOp(db, tabsPage(rows))).toMatchObject({
      inserted: { stash_tabs: 1 },
      kept: { stash_tabs: 1 },
    });
    expect(tracked(db)).toEqual([
      { id: 'held', tracked: 0 },
      { id: 'new', tracked: 0 },
    ]);
    const after = db.prepare('SELECT * FROM stash_tabs ORDER BY id').all();
    expect(runOp(db, tabsPage(rows))).toMatchObject({ inserted: {}, kept: { stash_tabs: 2 } });
    expect(db.prepare('SELECT * FROM stash_tabs ORDER BY id').all()).toEqual(after);
    expect(db.prepare("SELECT * FROM stash_tabs WHERE id = 'new'").get()).toEqual({
      league: 'Standard',
      id: 'new',
      name: 'Tab new',
      type: 'CurrencyStash',
      tab_index: 0,
      colour: '1,2,3',
      tracked: 0,
      first_seen_at_ms: 10,
      last_seen_at_ms: 20,
    });
  });
});

describe('snapshot total', () => {
  it('with an excluded row the total is the sum of unit_chaos times stack_size over the rows with excluded_at NULL, a never-repriced total of 100 with a manual row of unit 10 stack 2 gives 120, and a snapshot with neither keeps its old total, NULL included', () => {
    // Old total 100 = 50 + 35 + the excluded 5 x 3.
    const excluded = [
      item(1, 1, { unit_chaos: 50 }),
      item(1, 2, { unit_chaos: 35 }),
      item(1, 3, { unit_chaos: 5, stack_size: 3, excluded_at: 7 }),
    ];
    expect(snapshotTotal(snapshot(1), excluded)).toBe(85);
    // Never repriced: 40 + 30 x 2 + an unpriced row = 100, plus the manual 10 x 2.
    const manual = [
      item(2, 1, { unit_chaos: 40 }),
      item(2, 2, { unit_chaos: 30, stack_size: 2, match_kind: 'approx' }),
      item(2, 3, { unit_chaos: null, match_kind: 'unpriced' }),
      item(2, 4, { tab_id: 'manual', unit_chaos: 10, stack_size: 2, match_kind: 'manual' }),
    ];
    expect(snapshotTotal(snapshot(2), manual)).toBe(120);
    // Neither: the old total as stored, NULL too, whatever the rows sum to.
    const plain = [item(3, 1, { unit_chaos: 7 })];
    expect(snapshotTotal(snapshot(3, { total_chaos: 100 }), plain)).toBe(100);
    expect(snapshotTotal(snapshot(3, { total_chaos: null }), plain)).toBeNull();
    // Every row excluded: nothing counts.
    expect(snapshotTotal(snapshot(4), [item(4, 1, { excluded_at: 7 })])).toBe(0);
  });
});

describe('snapshot page', () => {
  it('maps the old kinds to exact, approx and none with unit_chaos NULL, leaves excluded and manual rows out, skips open and hidden snapshots, and an expired one keeps its total and loses its items to a prune mark in the op', () => {
    const items = [
      item(1, 1, { unit_chaos: 40, match_kind: 'exact' }),
      item(1, 2, { unit_chaos: 30, stack_size: 2, match_kind: 'approx' }),
      item(1, 3, { unit_chaos: null, match_kind: 'unpriced' }),
      item(1, 4, { tab_id: 'manual', unit_chaos: 10, stack_size: 2, match_kind: 'manual' }),
      item(1, 5, { excluded_at: 7 }),
      item(2, 1, {}),
      item(3, 1, {}),
      item(4, 1, {}),
    ];
    const rows = [
      snapshot(1),
      snapshot(2, { closed_ms: null }),
      snapshot(3, { hidden_at_ms: 9 }),
      snapshot(4),
    ];
    const mapped = mapStashSnapshotPage(rows, items, new Set([-4]));
    expect(mapped.counts).toMatchObject({ open: 1, hidden: 1, nullKey: 0 });
    expect(mapped.snapshots.map((s) => [s.oldId, s.prune, s.items.length, s.skips.manual])).toEqual(
      [
        [1, false, 3, 1],
        [4, true, 0, 0],
      ],
    );
    expect(mapped.snapshots[0]?.items.map((i) => [i.matchKind, i.unitChaos])).toEqual([
      ['exact', 40],
      ['approx', 30],
      ['none', null],
    ]);

    // Any kind but exact and approx is none, its price dropped even when the old row held one.
    const odd = mapStashSnapshotPage(
      [snapshot(5)],
      [item(5, 1, { unit_chaos: 9, match_kind: 'unpriced' })],
      new Set(),
    );
    expect(odd.snapshots[0]?.items.map((i) => [i.matchKind, i.unitChaos])).toEqual([
      ['none', null],
    ]);

    const db = exportPgDb();
    const report = runOp(db, snapshotsPage(rows, items, new Set([-4])));
    expect(report).toMatchObject({
      inserted: { stash_snapshots: 2, stash_snapshot_items: 3, stash_item_prunes: 1 },
      skipped: { open: 1, hidden: 1, manual: 1 },
    });
    expect(
      db
        .prepare(
          'SELECT taken_at_ms, complete, total_chaos, closed_at_ms, pass_at_ms FROM stash_snapshots ORDER BY taken_at_ms',
        )
        .all(),
    ).toEqual([
      { taken_at_ms: 1_000, complete: 1, total_chaos: 120, closed_at_ms: 1_001, pass_at_ms: null },
      { taken_at_ms: 4_000, complete: 1, total_chaos: 100, closed_at_ms: 4_001, pass_at_ms: null },
    ]);
    expect(
      db
        .prepare(
          'SELECT s.taken_at_ms, p.pruned_at_ms FROM stash_item_prunes AS p JOIN stash_snapshots AS s ON s.id = p.snapshot_id',
        )
        .all(),
    ).toEqual([{ taken_at_ms: 4_000, pruned_at_ms: NOW }]);

    // A second run, or a walk the store already holds at that (league, taken_at_ms): kept, nothing doubled.
    const again = runOp(db, snapshotsPage(rows, items, new Set([-4])));
    expect(again).toMatchObject({ inserted: {}, kept: { stash_snapshots: 2 } });
    expect(count(db, 'stash_snapshots')).toBe(2);
    expect(count(db, 'stash_snapshot_items')).toBe(3);
    expect(count(db, 'stash_item_prunes')).toBe(1);
  });
});
