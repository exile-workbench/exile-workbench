// The Stash view (S31 R5, R6, R8): pure cells of the wealth total, its chart, the tabs and the texts of every empty state, no vue.
import type { StashSnapshotsAnswer, StashTabsAnswer, Status } from '@exile-workbench/contracts';
import { readErrorText, type HubRead } from '../../shell/api.ts';
import { fmtDateTime } from '../../shell/time.ts';
import { groupedAmount, MISSING } from '../shared/text.ts';

export type StashSnapshot = StashSnapshotsAnswer['snapshots'][number];
export type StashTab = StashTabsAnswer['tabs'][number];

/** R8: what Stash and Snapshots paint with no snapshot. */
export const NO_SNAPSHOT = 'no stash snapshot yet';
/** R8: the job both screens live on. */
export const STASH_WATCH = 'stash-watch';

/** R8: `stash-watch-poe1` absent from /status or disabled. */
export const stashWatchOff = (status: Pick<Status, 'workers'>): boolean =>
  !status.workers.some((w) => w.name === 'stash-watch-poe1' && w.enabled);

/** A total no pass priced is unknown, never 0. */
export const UNKNOWN = 'unknown';

/** A total in chaos, digits grouped. */
export const chaosText = (chaos: number | null): string =>
  chaos === null ? UNKNOWN : `${groupedAmount(chaos)} chaos`;

/** A total in divines, the missing mark with no rate (R5). */
export const divinesText = (divines: number | null): string =>
  divines === null ? MISSING : `${groupedAmount(divines)} divine`;

export type Wealth =
  | { readonly kind: 'none'; readonly text: string }
  | {
      readonly kind: 'total';
      /** Null reads unknown. */
      readonly chaos: number | null;
      /** Null reads the missing mark (R5). */
      readonly divines: number | null;
      readonly takenAt: string;
      /** The poe.ninja pass that priced the items, null with none. */
      readonly passAt: string | null;
      /** What the total covers, read under it. */
      readonly caption: string;
    };

/** The caption of a snapshot that carries no counts (TS-MOD-27: walked before they were kept, or no pass). */
const PRICED_ONLY = 'priced items only, the cheapest line where several fit one item';

const itemsText = (n: number): string => `${groupedAmount(n)} item${n === 1 ? '' : 's'}`;

/** A pass that priced none of a non-empty stash's items: its total of 0 is no value (S29 R14 sums priced items only). */
const pricedNone = ({ itemCounts }: StashSnapshot): boolean =>
  itemCounts !== undefined && itemCounts.priced === 0 && itemCounts.total > 0;

const captionOf = (s: StashSnapshot): string => {
  const counts = s.itemCounts;
  if (s.totalChaos === null || counts === undefined) {
    return PRICED_ONLY;
  }
  if (counts.total === 0) {
    return 'the walked tabs hold no item';
  }
  return counts.priced === 0
    ? `the poe.ninja pass priced none of the ${itemsText(counts.total)}`
    : `priced ${groupedAmount(counts.priced)} of ${itemsText(counts.total)}, the cheapest line where several fit one item`;
};

/** The snapshot's total, null when unknown: no pass, or a pass that priced none of its items. Every screen reads it. */
export const totalOf = (s: StashSnapshot): number | null =>
  s.totalChaos === null || pricedNone(s) ? null : s.totalChaos;

/** R5: total over the pass's divine rate, null when either is unknown. */
export const divinesOf = (s: Pick<StashSnapshot, 'totalChaos' | 'divineChaos'>): number | null =>
  s.totalChaos === null || s.divineChaos === null || s.divineChaos <= 0
    ? null
    : s.totalChaos / s.divineChaos;

/** R5: the newest complete snapshot of a list newest first. */
export const wealthOf = (snapshots: readonly StashSnapshot[]): Wealth => {
  const newest = snapshots.find((s) => s.complete === true);
  if (newest === undefined) {
    const text = snapshots.length === 0 ? NO_SNAPSHOT : 'no complete stash snapshot yet';
    return { kind: 'none', text };
  }
  const totalChaos = totalOf(newest);
  return {
    kind: 'total',
    chaos: totalChaos,
    divines: divinesOf({ totalChaos, divineChaos: newest.divineChaos }),
    takenAt: fmtDateTime(newest.takenAtMs),
    passAt: newest.passAtMs === null ? null : fmtDateTime(newest.passAtMs),
    caption: captionOf(newest),
  };
};

export type ChartPoint = { readonly takenAtMs: number; readonly chaos: number | null };

/** R5: the complete snapshots oldest first, cut to the span between the first and the last known total. */
export const chartOf = (snapshots: readonly StashSnapshot[]): readonly ChartPoint[] => {
  const points = snapshots
    .filter((s) => s.complete === true)
    .toReversed()
    .map((s) => ({ takenAtMs: s.takenAtMs, chaos: totalOf(s) }));
  const known = (p: ChartPoint): boolean => p.chaos !== null;
  return points.slice(Math.max(0, points.findIndex(known)), points.findLastIndex(known) + 1);
};

/** GGG's tab type as words: `PremiumStash` reads Premium, `DivinationCardStash` Divination card. */
export const tabTypeText = (type: string): string => {
  const words = type.replace(/Stash$/u, '').replace(/([a-z0-9])([A-Z])/gu, '$1 $2');
  return words === '' ? type : words.slice(0, 1) + words.slice(1).toLowerCase();
};

/** R6: why a press of the tracked switch changed nothing. */
export const trackFailureText = (r: Exclude<HubRead<unknown>, { readonly kind: 'ok' }>): string => {
  switch (r.kind) {
    case 'refused':
      return r.status === 404 ? 'unknown tab' : `the daemon refused: ${readErrorText(r)}`;
    case 'down':
      return 'the daemon did not answer, try again';
    case 'unparsed':
      return readErrorText(r);
  }
};
