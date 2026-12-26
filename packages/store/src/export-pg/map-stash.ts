// The old stash mappers (S36 R7, R8, R9, D-S36-5, D-S36-8): a tab row, and a page of snapshots with their item rows as the Hub last showed them, each snapshot judged expired or kept by the run's one retention judgement.
import type { StashItemRow, StashSnapshotRow, StashTabRow } from '../stash/types.ts';
import { numberOf, textOf, type OldRow } from './types.ts';

/** An old tab as stash_tabs holds it (S29 data). */
export type OldTab = StashTabRow & { readonly league: string };

/** An old closed snapshot as stash_snapshots holds it, but the id SQLite allocates. */
type OldSnapshot = Omit<StashSnapshotRow, 'id' | 'passAtMs' | 'closedAtMs'> & {
  readonly league: string;
  readonly closedAtMs: number;
};

/**
 * The old item rows of one snapshot that do not land as items, by reason: `excluded` (excluded_at set), `manual` (the
 * old added-by-hand tab, raw only, D-S36-8 (a)), `pruned` (the run's judgement took them, R8), `nullItem` (a key or
 * a required column NULL); the report names them as SKIP_REASONS does.
 */
type ItemSkips = {
  readonly excluded: number;
  readonly manual: number;
  readonly pruned: number;
  readonly nullItem: number;
};

/** One old snapshot the op inserts unless the store holds its (league, taken_at_ms). */
export type SnapshotPlan = {
  readonly oldId: number;
  readonly snapshot: OldSnapshot;
  /** Empty when `prune`: the judgement took its items (R8). */
  readonly items: readonly StashItemRow[];
  readonly prune: boolean;
  /** Every old item row of the snapshot: a held key counts them all `withSnapshot`. */
  readonly rows: number;
  readonly skips: ItemSkips;
};

/**
 * Snapshots not planned: `open`, `hidden`, `nullKey` (league, id or taken_at_ms NULL); item rows not planned:
 * `withSnapshot` (their snapshot is not planned), `orphan` (no snapshot of the page holds them).
 */
type PageSkips = {
  open: number;
  hidden: number;
  nullKey: number;
  withSnapshot: number;
  orphan: number;
};

export type SnapshotPage = {
  readonly snapshots: readonly SnapshotPlan[];
  readonly counts: PageSkips;
};
/** The old Hub's added-by-hand tab (old: Stash/StashModels.cs). */
const MANUAL_TAB = 'manual';

/** R7: one old stash_tabs row. */
export const mapStashTab = (
  row: OldRow,
):
  | { readonly kind: 'row'; readonly row: OldTab }
  | { readonly kind: 'skip'; readonly reason: string } => {
  const league = textOf(row, 'league');
  const id = textOf(row, 'id');
  const name = textOf(row, 'name');
  const type = textOf(row, 'type');
  const tabIndex = numberOf(row, 'tab_index');
  const firstSeenAtMs = numberOf(row, 'first_seen_ms');
  const lastSeenAtMs = numberOf(row, 'last_seen_ms');
  if (
    league === null ||
    id === null ||
    name === null ||
    type === null ||
    tabIndex === null ||
    firstSeenAtMs === null ||
    lastSeenAtMs === null
  ) {
    return { kind: 'skip', reason: 'null:key' };
  }
  return {
    kind: 'row',
    row: {
      league,
      id,
      name,
      type,
      tabIndex,
      colour: textOf(row, 'colour'),
      tracked: row['tracked'] === true,
      firstSeenAtMs,
      lastSeenAtMs,
    },
  };
};

/** A cell that holds a value: neither SQL NULL nor absent. */
export const isSet = (value: unknown): boolean => value !== null && value !== undefined;

/** Any row the driver or a fake hands: the rules read only two cells. */
type AnyRow = Readonly<Record<string, unknown>>;

const isExcluded = (item: AnyRow): boolean => isSet(item['excluded_at']);

const isManual = (item: AnyRow): boolean => item['tab_id'] === MANUAL_TAB;

/** An item row the old Hub showed and counted: excluded_at NULL, not the manual tab (R8). */
export const isShownItem = (item: AnyRow): boolean => !isExcluded(item) && !isManual(item);

/** old: Stash/StashModels.cs:105, a row's value is unit_chaos x stack_size, nothing when unpriced. */
const valueOf = (item: OldRow): number => {
  const unit = numberOf(item, 'unit_chaos');
  return unit === null ? 0 : unit * (numberOf(item, 'stack_size') ?? 0);
};

/** R9: with an excluded or manual row, the sum over the rows the Hub counted (excluded_at NULL, manual included); else the old total. */
export const snapshotTotal = (snapshot: OldRow, items: readonly OldRow[]): number | null => {
  if (!items.some((item) => isExcluded(item) || isManual(item))) {
    return numberOf(snapshot, 'total_chaos');
  }
  return items.filter((item) => !isExcluded(item)).reduce((sum, item) => sum + valueOf(item), 0);
};

/** S29's strict kind: the old `unpriced` (and any other) is `none`, its price dropped; null when a key or a required column is NULL. */
export const mapStashItem = (item: OldRow): StashItemRow | null => {
  const tabId = textOf(item, 'tab_id');
  const itemId = textOf(item, 'item_id');
  const typeLine = textOf(item, 'type_line');
  const baseType = textOf(item, 'base_type');
  const name = textOf(item, 'name');
  const frameType = numberOf(item, 'frame_type');
  if (
    tabId === null ||
    itemId === null ||
    typeLine === null ||
    baseType === null ||
    name === null ||
    frameType === null
  ) {
    return null;
  }
  const kind = textOf(item, 'match_kind');
  const matchKind = kind === 'exact' || kind === 'approx' ? kind : 'none';
  return {
    tabId,
    itemId,
    typeLine,
    baseType,
    name,
    frameType,
    stackSize: numberOf(item, 'stack_size'),
    ilvl: numberOf(item, 'ilvl'),
    unitChaos: matchKind === 'none' ? null : numberOf(item, 'unit_chaos'),
    matchKind,
  };
};

type Judged =
  | { readonly kind: 'open' | 'hidden' | 'nullKey'; readonly rows: number }
  | { readonly kind: 'plan'; readonly plan: SnapshotPlan };

const planOf = (
  row: OldRow,
  at: {
    readonly oldId: number;
    readonly league: string;
    readonly takenAtMs: number;
    readonly closedAtMs: number;
    readonly prune: boolean;
  },
  items: readonly OldRow[],
): SnapshotPlan => {
  const { prune } = at;
  const shown = items.filter(isShownItem);
  const mapped = shown.map(mapStashItem);
  const landed = mapped.filter((item) => item !== null);
  return {
    oldId: at.oldId,
    snapshot: {
      league: at.league,
      takenAtMs: at.takenAtMs,
      complete: row['complete'] === true,
      totalChaos: snapshotTotal(row, items),
      divineChaos: numberOf(row, 'divine_chaos'),
      tabsWalked: numberOf(row, 'tabs_walked'),
      error: textOf(row, 'error'),
      closedAtMs: at.closedAtMs,
    },
    items: prune ? [] : landed,
    prune,
    rows: items.length,
    skips: {
      excluded: items.filter(isExcluded).length,
      manual: items.filter((item) => !isExcluded(item) && isManual(item)).length,
      pruned: prune ? shown.length : 0,
      nullItem: prune ? 0 : mapped.length - landed.length,
    },
  };
};

const judge = (row: OldRow, items: readonly OldRow[], expired: ReadonlySet<number>): Judged => {
  const oldId = numberOf(row, 'id');
  const league = textOf(row, 'league');
  const takenAtMs = numberOf(row, 'taken_at_ms');
  if (oldId === null || league === null || takenAtMs === null) {
    return { kind: 'nullKey', rows: items.length };
  }
  const closedAtMs = numberOf(row, 'closed_ms');
  if (closedAtMs === null) {
    return { kind: 'open', rows: items.length };
  }
  if (isSet(row['hidden_at_ms'])) {
    return { kind: 'hidden', rows: items.length };
  }
  return {
    kind: 'plan',
    plan: planOf(row, { oldId, league, takenAtMs, closedAtMs, prune: expired.has(-oldId) }, items),
  };
};

/** R8: one page of old snapshots with every item row of theirs; `expired` holds `-<old id>` of each snapshot the run's judgement prunes. */
export const mapStashSnapshotPage = (
  snapshots: readonly OldRow[],
  items: readonly OldRow[],
  expired: ReadonlySet<number>,
): SnapshotPage => {
  const bySnapshot = Map.groupBy(items, (item) => numberOf(item, 'snapshot_id'));
  const counts: PageSkips = { open: 0, hidden: 0, nullKey: 0, withSnapshot: 0, orphan: 0 };
  const plans: SnapshotPlan[] = [];
  for (const row of snapshots) {
    const id = numberOf(row, 'id');
    const own = bySnapshot.get(id) ?? [];
    bySnapshot.delete(id);
    const judged = judge(row, own, expired);
    if (judged.kind === 'plan') {
      plans.push(judged.plan);
    } else {
      counts[judged.kind] += 1;
      counts.withSnapshot += judged.rows;
    }
  }
  counts.orphan = [...bySnapshot.values()].reduce((sum, rows) => sum + rows.length, 0);
  return { snapshots: plans, counts };
};
