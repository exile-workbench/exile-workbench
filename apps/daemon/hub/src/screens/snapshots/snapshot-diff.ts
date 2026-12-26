// The diff of two stash snapshots (S31 R7): the count and chaos change per (name, type line), an unpriced item's chaos unknown, never 0.
import type { StashSnapshotItemsAnswer } from '@exile-workbench/contracts';

export type StashItem = StashSnapshotItemsAnswer['items'][number];

export type DiffRow = {
  readonly name: string;
  readonly typeLine: string;
  readonly count: number;
  /** Null: an item of the key has no price in one of the snapshots. */
  readonly chaos: number | null;
  /** A price of the key is the cheapest of several lines nothing tells apart. */
  readonly approx: boolean;
};

type Side = { readonly count: number; readonly chaos: number | null; readonly approx: boolean };

const NONE: Side = { count: 0, chaos: 0, approx: false } as const;

/** Below this a chaos change is the noise of summing fractions. */
const NOISE_CHAOS = 0.005;

// One string per key: the NUL separator cannot occur in a name.
const keyOf = (item: StashItem): string => `${item.name}\u0000${item.typeLine}`;

/** The items of one stack: GGG leaves a single item's size out. */
export const stackOf = (item: Pick<StashItem, 'stackSize'>): number =>
  Math.max(item.stackSize ?? 1, 1);

const plus = (side: Side, item: StashItem): Side => {
  const stack = stackOf(item);
  return {
    count: side.count + stack,
    chaos:
      side.chaos === null || item.unitChaos === null ? null : side.chaos + item.unitChaos * stack,
    approx: side.approx || item.matchKind === 'approx',
  };
};

const sidesOf = (items: readonly StashItem[]): ReadonlyMap<string, Side> => {
  const sides = new Map<string, Side>();
  for (const item of items) {
    const key = keyOf(item);
    sides.set(key, plus(sides.get(key) ?? NONE, item));
  }
  return sides;
};

const changeOf = (from: Side, to: Side): Pick<DiffRow, 'count' | 'chaos' | 'approx'> => {
  const chaos = from.chaos === null || to.chaos === null ? null : to.chaos - from.chaos;
  return {
    count: to.count - from.count,
    chaos: chaos !== null && Math.abs(chaos) < NOISE_CHAOS ? 0 : chaos,
    approx: from.approx || to.approx,
  };
};

// No change: the same count at the same worth, or the same count unpriced in both.
const unchanged = (from: Side, to: Side, row: Pick<DiffRow, 'count' | 'chaos'>): boolean =>
  row.count === 0 && (row.chaos === 0 || (from.chaos === null && to.chaos === null));

// The largest change first, an unknown one last.
const byChaos = (a: DiffRow, b: DiffRow): number => {
  if (a.chaos === null || b.chaos === null) {
    return Number(a.chaos === null) - Number(b.chaos === null);
  }
  return Math.abs(b.chaos) - Math.abs(a.chaos);
};

/** What changed from snapshot `a` to the later `b`: every key with a change, by its absolute chaos change. */
export const diffSnapshots = (
  a: readonly StashItem[],
  b: readonly StashItem[],
): readonly DiffRow[] => {
  const before = sidesOf(a);
  const after = sidesOf(b);
  const keys = new Map([...a, ...b].map((item) => [keyOf(item), item]));
  return [...keys]
    .flatMap(([key, { name, typeLine }]) => {
      const from = before.get(key) ?? NONE;
      const to = after.get(key) ?? NONE;
      const change = changeOf(from, to);
      return unchanged(from, to, change) ? [] : [{ name, typeLine, ...change }];
    })
    .toSorted(byChaos);
};
