// The Snapshots view (S31 R7): pure cells of the list, of one snapshot's items and of a diff, no vue.
import { fmtDateTime } from '../../shell/time.ts';
import { countText, MISSING } from '../shared/text.ts';
import { chaosText, totalOf, UNKNOWN, type StashSnapshot } from '../stash/stash-view.ts';
import { stackOf, type DiffRow, type StashItem } from './snapshot-diff.ts';

/** S29 R16: what a snapshot past the kept days paints, and the rule behind it. */
export const ITEMS_GONE = 'items of this snapshot are no longer kept';
export const KEEP_RULE =
  "Items are kept for 7 days, then only for each day's last complete snapshot; totals are kept for good.";

type Tone = 'pos' | 'warn' | 'muted';

export type SnapshotCells = {
  readonly when: string;
  readonly state: { readonly text: string; readonly tone: Tone };
  readonly total: string;
  readonly tabs: string;
  readonly error: string;
};

// Why a walk stopped, in words (S29's walk): any other error is the trade client's own sentence.
const ERRORS: Readonly<Record<string, string>> = {
  interrupted: 'the daemon stopped during the walk',
  'tab moved': 'a tab moved during the walk',
  'item repeated': 'one item came twice in one walk',
} as const;

const errorText = (error: string): string =>
  ERRORS[error] ?? (error.startsWith('store ') ? 'the items were not stored' : error);

const stateOf = (complete: StashSnapshot['complete']): SnapshotCells['state'] => {
  if (complete === null) {
    return { text: 'walking', tone: 'muted' };
  }
  return complete ? { text: 'complete', tone: 'pos' } : { text: 'partial', tone: 'warn' };
};

export const snapshotCells = (snapshot: StashSnapshot): SnapshotCells => ({
  when: fmtDateTime(snapshot.takenAtMs),
  state: stateOf(snapshot.complete),
  // A complete walk no pass priced, or whose pass priced none of its items, has an unknown total; a walk that is not
  // complete has none.
  total:
    snapshot.totalChaos === null && snapshot.complete !== true
      ? MISSING
      : chaosText(totalOf(snapshot)),
  tabs: snapshot.tabsWalked === null ? MISSING : countText(snapshot.tabsWalked),
  error: snapshot.error === null ? '' : errorText(snapshot.error),
});

type Named = { readonly label: string; readonly sub: string | null; readonly title: string };

const named = (name: string, typeLine: string): Named =>
  name === ''
    ? { label: typeLine, sub: null, title: typeLine }
    : { label: name, sub: typeLine, title: `${name} ${typeLine}` };

/** The match as a chip: `approx` is never painted like an exact price. */
const MATCH = {
  exact: { text: 'exact', tone: 'muted' },
  approx: { text: 'approx', tone: 'warn' },
  none: { text: 'unpriced', tone: 'muted' },
} as const satisfies Record<StashItem['matchKind'], { readonly text: string; readonly tone: Tone }>;

export type ItemCells = Named & {
  readonly stack: string;
  readonly unit: string;
  readonly match: { readonly text: string; readonly tone: Tone };
};

const worthOf = (item: StashItem): number =>
  item.unitChaos === null ? -1 : item.unitChaos * stackOf(item);

/** One snapshot's items, the worthiest first, the unpriced last. */
export const byWorth = (items: readonly StashItem[]): readonly StashItem[] =>
  items.toSorted((a, b) => worthOf(b) - worthOf(a));

export const itemCells = (item: StashItem): ItemCells => ({
  ...named(item.name, item.typeLine),
  stack: countText(stackOf(item)),
  unit: item.unitChaos === null ? MISSING : chaosText(item.unitChaos),
  match: MATCH[item.matchKind],
});

export type DiffCells = Named & {
  readonly count: string;
  readonly chaos: string;
  readonly ink: 'pos' | 'neg' | null;
  readonly approx: boolean;
};

const inkOf = (chaos: number | null): DiffCells['ink'] => {
  if (chaos === null || chaos === 0) {
    return null;
  }
  return chaos > 0 ? 'pos' : 'neg';
};

const signed = (value: number, text: string): string => (value > 0 ? `+${text}` : text);

export const diffCells = (row: DiffRow): DiffCells => ({
  ...named(row.name, row.typeLine),
  count: signed(row.count, countText(row.count)),
  chaos: row.chaos === null ? UNKNOWN : signed(row.chaos, chaosText(row.chaos)),
  ink: inkOf(row.chaos),
  approx: row.approx,
});
