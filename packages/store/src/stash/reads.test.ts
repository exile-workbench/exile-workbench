// @layer unit. S29 R8, R15: the tab, snapshot and item pages in order, the newest complete walk, each a SEARCH with no SCAN.
import type Database from 'better-sqlite3';
import type { CompiledQuery } from 'kysely';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { fullSchemaDb } from '../../testing/full-schema.ts';
import {
  itemsPage,
  itemsQuery,
  newestComplete,
  newestCompleteQuery,
  snapshotsPage,
  snapshotsQuery,
} from './reads.ts';
import { tabsOf, tabsQuery } from './tabs.ts';

const LEAGUE = LeagueIdSchema.parse('Mercenaries');

const snapshot = (db: Database.Database, takenAtMs: number, complete: number | null): void => {
  db.prepare(
    'INSERT INTO stash_snapshots (league, taken_at_ms, complete, closed_at_ms) VALUES (?, ?, ?, ?)',
  ).run(LEAGUE, takenAtMs, complete, complete === null ? null : takenAtMs + 1);
};

const planOf = (db: Database.Database, q: CompiledQuery): string[] =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${q.sql}`)
    .all(...q.parameters)
    .map((row) => z.object({ detail: z.string() }).parse(row).detail);

describe('stash reads', () => {
  it('tabs come by tab index, of the league only', () => {
    const db = fullSchemaDb();
    const insert = db.prepare(
      "INSERT INTO stash_tabs (league, id, name, type, tab_index, colour, tracked, first_seen_at_ms, last_seen_at_ms) VALUES (?, ?, 'n', 'QuadStash', ?, NULL, 0, 1, 2)",
    );
    insert.run(LEAGUE, 'a', 2);
    insert.run(LEAGUE, 'b', 0);
    insert.run('Standard', 'c', 1);
    expect(tabsOf(db, LEAGUE).map((t) => [t.id, t.tracked])).toEqual([
      ['b', false],
      ['a', false],
    ]);
  });

  it('TS-MOD-27: a snapshot carries its item counts only when both are stored and priced is at most total', () => {
    const db = fullSchemaDb();
    const insert = db.prepare(
      'INSERT INTO stash_snapshots (league, taken_at_ms, complete, closed_at_ms, priced_items, total_items) VALUES (?, ?, 1, ?, ?, ?)',
    );
    const pairs = [
      [2, 5],
      [0, 0],
      [2, null],
      [null, 5],
      [6, 5],
      [null, null],
    ] as const;
    pairs.forEach(([priced, total], n) => insert.run(LEAGUE, 1000 + n, 1001 + n, priced, total));
    const rows = snapshotsPage(db, { league: LEAGUE, before: null, limit: 10 }).toReversed();
    expect(rows.map((s) => s.itemCounts ?? null)).toEqual([
      { priced: 2, total: 5 },
      { priced: 0, total: 0 },
      null,
      null,
      null,
      null,
    ]);
    expect(rows.every((s) => !('pricedItems' in s) && !('totalItems' in s))).toBe(true);
  });

  it('snapshots page newest first, two of one instant neither repeated nor lost, and newestComplete skips open and incomplete ones', () => {
    const db = fullSchemaDb();
    snapshot(db, 1000, 1);
    snapshot(db, 2000, 1);
    snapshot(db, 2000, 0);
    snapshot(db, 3000, null);
    db.exec(
      "INSERT INTO stash_snapshots (league, taken_at_ms, complete, closed_at_ms) VALUES ('Standard', 9000, 1, 9001)",
    );
    const page = (before: number | null) =>
      snapshotsPage(db, { league: LEAGUE, before, limit: 2 }).map((s) => s.id);
    expect([page(null), page(3), page(1)]).toEqual([[4, 3], [2, 1], []]);
    expect(snapshotsPage(db, { league: LEAGUE, before: null, limit: 1 })[0]).toMatchObject({
      complete: null,
      closedAtMs: null,
    });
    expect(newestComplete(db, LEAGUE)).toMatchObject({ id: 2, takenAtMs: 2000, complete: true });
    expect(newestComplete(db, LeagueIdSchema.parse('Hardcore'))).toBeNull();
  });

  it('items page after a cursor by tab then item', () => {
    const db = fullSchemaDb();
    const insert = db.prepare(
      "INSERT INTO stash_snapshot_items VALUES (?, ?, ?, 'Orb', 'Orb', '', 5, 1, NULL, NULL, 'none')",
    );
    for (const [snap, tabId, itemId] of [
      [1, 'b', '1'],
      [1, 'a', '2'],
      [1, 'a', '1'],
      [2, 'a', '0'],
    ] as const) {
      insert.run(snap, tabId, itemId);
    }
    const page = (after: { tabId: string; itemId: string } | null) =>
      itemsPage(db, { snapshotId: 1, after, limit: 2 }).map((i) => `${i.tabId}/${i.itemId}`);
    expect([page(null), page({ tabId: 'a', itemId: '2' })]).toEqual([['a/1', 'a/2'], ['b/1']]);
  });

  it('every read plans as a SEARCH with no SCAN', () => {
    const db = fullSchemaDb();
    const queries = [
      tabsQuery(LEAGUE),
      snapshotsQuery(LEAGUE, null, 10),
      snapshotsQuery(LEAGUE, 3, 10),
      newestCompleteQuery(LEAGUE),
      itemsQuery(1, null, 10),
      itemsQuery(1, { tabId: 'a', itemId: '1' }, 10),
    ];
    for (const q of queries) {
      const plan = planOf(db, q);
      expect(plan.some((line) => line.startsWith('SEARCH'))).toBe(true);
      expect(plan.filter((line) => /^SCAN stash_/.test(line))).toEqual([]);
    }
    expect(planOf(db, snapshotsQuery(LEAGUE, 3, 10)).join(' ')).toContain(
      'stash_snapshots_league_taken_idx',
    );
  });
});
