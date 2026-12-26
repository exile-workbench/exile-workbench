// The import op's stash branch (S36 R7, R8): old tabs by their key, and a page of old snapshots each written with its items or its prune mark, inside the op's one transaction.
import type Database from 'better-sqlite3';
import { markQuery } from '../stash/retention.ts';
import { runOf } from '../stash/tabs.ts';
import { mapStashSnapshotPage, mapStashTab, type SnapshotPlan } from './map-stash.ts';
import type { ExportLine, OldRow } from './types.ts';

/** S36 R8: a stash_snapshots page's item rows, the run's expired `-<old id>` set and its one wall-clock reading. */
export type StashPage = {
  readonly items: readonly OldRow[];
  readonly expired: ReadonlySet<number>;
  readonly startedAt: number;
};

/** What the stash branch reads of the import op's page. */
type PageOf = {
  readonly table: string;
  readonly lines: readonly ExportLine[];
  readonly nowMs: number;
  readonly stash?: StashPage;
};

type Counter = {
  readonly add: (count: 'inserted' | 'kept' | 'skipped', key: string, n?: number) => void;
};

type StashRun = {
  readonly db: Database.Database;
  readonly page: PageOf;
  readonly tally: Counter;
};

const TAB_SQL =
  'INSERT INTO stash_tabs (league, id, name, type, tab_index, colour, tracked, first_seen_at_ms, last_seen_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (league, id) DO NOTHING';
const HELD_SQL = 'SELECT 1 FROM stash_snapshots WHERE league = ? AND taken_at_ms = ? LIMIT 1';
const SNAPSHOT_SQL =
  'INSERT INTO stash_snapshots (league, taken_at_ms, complete, total_chaos, divine_chaos, pass_at_ms, tabs_walked, error, closed_at_ms) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)';
const ITEM_SQL =
  'INSERT INTO stash_snapshot_items (snapshot_id, tab_id, item_id, type_line, base_type, name, frame_type, stack_size, ilvl, unit_chaos, match_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

/** The report's name of each skip reason, as mapStashTab names its own (`null:key`). */
const reportName = (reason: string): string =>
  new Map([
    ['nullKey', 'null:key'],
    ['nullItem', 'null:item'],
    ['withSnapshot', 'with-snapshot'],
  ]).get(reason) ?? reason;

/** A reason counted only when it holds rows, so the report names no empty reason. */
const skip = (tally: Counter, reason: string, n: number): void => {
  if (n > 0) {
    tally.add('skipped', reportName(reason), n);
  }
};

/** R7: a held (league, id) keeps the user's own `tracked` choice, counted kept. */
export const importTab = ({ db, tally }: StashRun, line: ExportLine): void => {
  const mapped = mapStashTab(line.row);
  if (mapped.kind === 'skip') {
    tally.add('skipped', mapped.reason);
    return;
  }
  const t = mapped.row;
  const added = db
    .prepare(TAB_SQL)
    .run(
      t.league,
      t.id,
      t.name,
      t.type,
      t.tabIndex,
      t.colour,
      Number(t.tracked),
      t.firstSeenAtMs,
      t.lastSeenAtMs,
    ).changes;
  tally.add(added === 1 ? 'inserted' : 'kept', 'stash_tabs');
};

/** R8: one old snapshot by its natural key, with its items or, when expired, its prune mark. */
const importSnapshot = ({ db, page, tally }: StashRun, plan: SnapshotPlan): void => {
  const s = plan.snapshot;
  if (db.prepare(HELD_SQL).get(s.league, s.takenAtMs) !== undefined) {
    tally.add('kept', 'stash_snapshots');
    skip(tally, 'withSnapshot', plan.rows);
    return;
  }
  const id = Number(
    db
      .prepare(SNAPSHOT_SQL)
      .run(
        s.league,
        s.takenAtMs,
        s.complete === null ? null : Number(s.complete),
        s.totalChaos,
        s.divineChaos,
        s.tabsWalked,
        s.error,
        s.closedAtMs,
      ).lastInsertRowid,
  );
  tally.add('inserted', 'stash_snapshots');
  const item = db.prepare(ITEM_SQL);
  for (const i of plan.items) {
    item.run(
      id,
      i.tabId,
      i.itemId,
      i.typeLine,
      i.baseType,
      i.name,
      i.frameType,
      i.stackSize,
      i.ilvl,
      i.unitChaos,
      i.matchKind,
    );
  }
  tally.add('inserted', 'stash_snapshot_items', plan.items.length);
  for (const [reason, n] of Object.entries(plan.skips)) {
    skip(tally, reason, n);
  }
  if (plan.prune) {
    runOf(db, markQuery(id, page.stash?.startedAt ?? page.nowMs));
    tally.add('inserted', 'stash_item_prunes');
  }
};

/** R8: the page's snapshots, open and hidden ones counted by reason and written raw only. */
export const importSnapshots = (run: StashRun): void => {
  const { page, tally } = run;
  if (page.stash === undefined) {
    throw new Error(`export-pg import: ${page.table} page carries no stash items`);
  }
  const mapped = mapStashSnapshotPage(
    page.lines.map((line) => line.row),
    page.stash.items,
    page.stash.expired,
  );
  for (const [reason, n] of Object.entries(mapped.counts)) {
    skip(tally, reason, n);
  }
  for (const plan of mapped.snapshots) {
    importSnapshot(run, plan);
  }
};
