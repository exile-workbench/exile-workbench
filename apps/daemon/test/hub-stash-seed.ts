// PoE1's 60 stash tabs and walks with items, as the Hub's PoE1 render paints them (S31 AC1), all synthetic, written by the store's own ops: seedStash. Test code only.
import type { StashItemRow } from '@exile-workbench/store';
import {
  belt,
  boots,
  DIVINE,
  HOUR,
  jewel,
  leagueOf,
  must,
  type OneStore,
  type Target,
} from './hub-seed-kit.ts';

const NAMED_TABS = [
  { name: 'Currency', type: 'CurrencyStash', colour: '#b08d3c' },
  { name: 'Maps and fragments', type: 'MapStash', colour: null },
  { name: 'Uniques', type: 'UniqueStash', colour: '#7f3b1c' },
  { name: `Dump ${'of everything '.repeat(6)}`, type: 'NormalStash', colour: '#2f6f4f' },
] as const;
const TAB_COUNT = 60;

const tabs = (): Parameters<OneStore['stash']['upsertTabs']>[1] =>
  Array.from({ length: TAB_COUNT }, (_, n) => ({
    ...(NAMED_TABS[n] ?? { name: `Tab ${String(n + 1)}`, type: 'PremiumStash', colour: null }),
    id: `tab-${String(n + 1)}`,
    tabIndex: n,
  }));

type Item = Omit<StashItemRow, 'tabId'>;
type Priced = Pick<StashItemRow, 'unitChaos' | 'matchKind' | 'stackSize'>;
type Kind = Pick<StashItemRow, 'name' | 'typeLine' | 'baseType' | 'frameType'>;

const currencyKind = (typeLine: string): Kind => ({
  name: '',
  typeLine,
  baseType: typeLine,
  frameType: 5,
});
const stashItem = (itemId: string, kind: Kind, priced: Priced): Item => ({
  itemId,
  ilvl: null,
  ...kind,
  ...priced,
});

const currencyTab = (divines: number): readonly Item[] => [
  stashItem('c1', currencyKind('Divine Orb'), {
    unitChaos: DIVINE,
    matchKind: 'exact',
    stackSize: divines,
  }),
  stashItem('c2', currencyKind('Chaos Orb'), {
    unitChaos: 1,
    matchKind: 'exact',
    stackSize: 1234,
  }),
  ...Array.from({ length: 40 }, (_, n) =>
    stashItem(`s${String(n)}`, currencyKind(`Deafening Essence ${String(n + 1)}`), {
      unitChaos: 3 + n / 10,
      matchKind: 'exact',
      stackSize: n + 1,
    }),
  ),
];
const uniquesTab = (): readonly Item[] => [
  stashItem('u1', jewel, { unitChaos: 1400.5, matchKind: 'approx', stackSize: null }),
  stashItem('u2', boots, { unitChaos: null, matchKind: 'none', stackSize: null }),
];
const uniqueKind = (name: string, typeLine: string): Kind => ({
  name,
  typeLine,
  baseType: typeLine,
  frameType: 3,
});
/** Only in the older walk, so the diff removes it. */
const removedItem = (): Item =>
  stashItem('u4', uniqueKind('Mageblood', 'Heavy Belt'), {
    unitChaos: 620,
    matchKind: 'exact',
    stackSize: null,
  });
/** Only in the newer walk: exact, approx and unpriced. */
const addedItems = (): readonly Item[] => [
  stashItem('u3', belt, { unitChaos: 9100, matchKind: 'exact', stackSize: null }),
  stashItem('u5', uniqueKind('Rational Doctrine', 'Cobalt Jewel'), {
    unitChaos: 45.5,
    matchKind: 'approx',
    stackSize: null,
  }),
  stashItem('u6', uniqueKind('Oni-Goroshi', 'Charan Sword'), {
    unitChaos: null,
    matchKind: 'none',
    stackSize: null,
  }),
];

type Walk = {
  readonly minutesAgo: number;
  readonly total: number;
  readonly items: { readonly currency: readonly Item[]; readonly uniques: readonly Item[] } | null;
};

/** A walk per ten minutes over two sessions with a break between, the newest two with items. */
const walks = (): readonly Walk[] => {
  const session = (from: number, base: number): readonly Walk[] =>
    Array.from({ length: 10 }, (_, n) => ({
      minutesAgo: from - n * 10,
      total: base + n * n * 40 - (n % 3) * 90,
      items: null,
    }));
  return [
    ...session(400, 6833.3),
    ...session(120, 7100.5),
    {
      minutesAgo: 20,
      total: 7533.1,
      items: { currency: currencyTab(14), uniques: [...uniquesTab(), removedItem()] },
    },
    {
      minutesAgo: 10,
      total: 17_332.9,
      items: { currency: currencyTab(16), uniques: [...uniquesTab(), ...addedItems()] },
    },
  ];
};

const seedWalk = async ({ game, store, nowMs }: Target, walk: Walk): Promise<void> => {
  const atMs = nowMs - walk.minutesAgo * 60_000;
  const id = must('open', await store.stash.openSnapshot(leagueOf(game), atMs));
  if (walk.items !== null) {
    must('items', await store.stash.writeTabItems(id, 'tab-1', walk.items.currency));
    must('items', await store.stash.writeTabItems(id, 'tab-3', walk.items.uniques));
  }
  must(
    'close',
    await store.stash.closeSnapshot(id, {
      complete: true,
      closedAtMs: atMs + 60_000,
      passAtMs: atMs,
      tabsWalked: TAB_COUNT,
      totalChaos: walk.total,
      divineChaos: DIVINE,
    }),
  );
};

export const seedStash = async (target: Target): Promise<void> => {
  const { game, store, nowMs } = target;
  must('tabs', await store.stash.upsertTabs(leagueOf(game), tabs(), nowMs - HOUR));
  for (const walk of walks()) {
    await seedWalk(target, walk);
  }
};
