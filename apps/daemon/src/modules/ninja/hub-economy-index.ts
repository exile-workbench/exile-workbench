// The Economy index (S15c R4 to R11): the stored passes' lines, their 7-day series and one page of them. Pure: no clock, no store.
import type {
  EconomyAnswer,
  EconomyCategory,
  EconomyQuery,
  EconomyRow,
  LeagueId,
  NinjaPriceTable,
} from '@exile-workbench/contracts';

/** R5: the window reaches 7 days back from the newest pass. */
export const ECONOMY_WINDOW_MS = 604_800_000;

export type EconomyLine = {
  readonly category: string;
  readonly name: string;
  readonly variant: string | null;
  readonly divines: number;
  readonly chaos: number;
  readonly thin: boolean;
};

/** `table` null: the row's prices did not read. */
export type PassTable = {
  readonly id: number;
  readonly ts: number;
  readonly table: NinjaPriceTable | null;
};

type IndexedLine = EconomyLine & {
  readonly series: readonly (number | null)[];
  readonly last7Pct: number | null;
};

export type EconomyIndex = {
  readonly lines: readonly IndexedLine[];
  readonly categories: readonly EconomyCategory[];
  readonly divineChaos: number;
  readonly exaltedChaos: number;
};

type EconomyPage = {
  readonly categories: readonly EconomyCategory[];
  readonly matched: number;
  readonly rows: readonly EconomyRow[];
};

// One string per key: the NUL separator cannot occur in a name, so `a|b` never collides.
export const keyOf = (l: EconomyLine): string =>
  `${l.category}\u0000${l.name}\u0000${l.variant ?? ''}`;

/** R4: the exchange lines in key order, then each unique name's lines in order. The first line of a key wins. */
export const economyLinesOf = (table: NinjaPriceTable): EconomyLine[] => {
  const seen = new Set<string>();
  const out: EconomyLine[] = [];
  const add = (line: EconomyLine): void => {
    const key = keyOf(line);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    out.push(line);
  };
  for (const [name, l] of Object.entries(table.lines)) {
    add({
      category: l.type,
      name,
      variant: null,
      divines: l.divines,
      chaos: l.chaos,
      thin: l.thin,
    });
  }
  for (const [name, ls] of Object.entries(table.uniques)) {
    for (const l of ls) {
      add({
        category: l.type,
        name,
        variant: l.variant,
        divines: l.divines,
        chaos: l.chaos,
        thin: l.thin,
      });
    }
  }
  return out;
};

/** R5: the ids of the window, oldest first, from rows newest first. */
export const windowOf = (
  rows: readonly { readonly id: number; readonly ts: number }[],
): number[] => {
  const newest = rows[0];
  if (newest === undefined) {
    return [];
  }
  const from = newest.ts - ECONOMY_WINDOW_MS;
  return rows
    .filter((r) => r.ts >= from)
    .map((r) => r.id)
    .reverse();
};

const divinesByKey = (table: NinjaPriceTable | null): ReadonlyMap<string, number> | null =>
  table === null ? null : new Map(economyLinesOf(table).map((l) => [keyOf(l), l.divines]));

// R6: one point per window pass against the first pass that priced the key.
const seriesOf = (
  key: string,
  passes: readonly (ReadonlyMap<string, number> | null)[],
): (number | null)[] => {
  let first: number | null = null;
  return passes.map((prices) => {
    const divines = prices?.get(key);
    if (divines === undefined) {
      return null;
    }
    first ??= divines;
    return (divines / first - 1) * 100;
  });
};

// R7: the last known point once two are known.
export const last7Of = (series: readonly (number | null)[]): number | null => {
  const known = series.filter((p): p is number => p !== null);
  return known.length >= 2 ? (known.at(-1) ?? null) : null;
};

// R8: each category of the newest lines once, in first-appearance order.
export const categoriesOf = (lines: readonly EconomyLine[]): EconomyCategory[] => {
  const counts = new Map<string, { lines: number; thin: number }>();
  for (const l of lines) {
    const c = counts.get(l.category) ?? { lines: 0, thin: 0 };
    counts.set(l.category, { lines: c.lines + 1, thin: c.thin + (l.thin ? 1 : 0) });
  }
  return [...counts].map(([category, c]) => ({ category, lines: c.lines, thin: c.thin }));
};

/** R6 to R8, R11: the window oldest first; null when the newest table is null or the window is empty. */
export const buildEconomyIndex = (window: readonly PassTable[]): EconomyIndex | null => {
  const newest = window.at(-1)?.table ?? null;
  if (newest === null) {
    return null;
  }
  const passes = window.map((p) => divinesByKey(p.table));
  const lines = economyLinesOf(newest);
  return {
    lines: lines.map((l) => {
      const series = seriesOf(keyOf(l), passes);
      return { ...l, series, last7Pct: last7Of(series) };
    }),
    categories: categoriesOf(lines),
    divineChaos: newest.divineChaos,
    exaltedChaos: newest.exaltedChaos,
  };
};

/** The answer of a state with no lines. */
export const emptyAnswer = (
  league: LeagueId | null,
  state: Exclude<EconomyAnswer['state'], 'ready'>,
): EconomyAnswer => ({
  ok: true,
  league,
  state,
  pass: null,
  divineChaos: null,
  exaltedChaos: null,
  categories: [],
  matched: 0,
  rows: [],
});

const textKey = (s: string): string => s.toUpperCase();

const compareText = (a: string, b: string): number => {
  const x = textKey(a);
  const y = textKey(b);
  if (x === y) {
    return 0;
  }
  return x < y ? -1 : 1;
};

// R10: a null or non-finite number sorts after every known one in both directions.
const compareNumber = (a: number | null, b: number | null, sign: number): number => {
  const knownA = a !== null && Number.isFinite(a);
  const knownB = b !== null && Number.isFinite(b);
  if (!knownA || !knownB) {
    return Number(knownB) - Number(knownA);
  }
  return sign * (a - b);
};

const compareBy = (sort: EconomyQuery['sort'], sign: number) => {
  switch (sort) {
    case 'name':
      return (a: IndexedLine, b: IndexedLine): number =>
        sign * compareText(`${a.name} ${a.variant ?? ''}`, `${b.name} ${b.variant ?? ''}`);
    case 'category':
      return (a: IndexedLine, b: IndexedLine): number => sign * compareText(a.category, b.category);
    case 'chaos':
      return (a: IndexedLine, b: IndexedLine): number => compareNumber(a.chaos, b.chaos, sign);
    case 'last7':
      return (a: IndexedLine, b: IndexedLine): number =>
        compareNumber(a.last7Pct, b.last7Pct, sign);
  }
};

const rowOf = (l: IndexedLine): EconomyRow => ({
  category: l.category,
  name: l.name,
  variant: l.variant,
  chaos: l.chaos,
  last7Pct: l.last7Pct,
  series: l.series,
  thin: l.thin,
});

/** R9, R10: the kept lines, sorted stably, then one page of them. */
export const fillEconomy = (
  index: Pick<EconomyIndex, 'lines' | 'categories'>,
  query: EconomyQuery,
): EconomyPage => {
  const every = query.category === undefined || query.category === 'all';
  const needle = (query.q ?? '').toLowerCase();
  const kept = index.lines.filter(
    (l) =>
      (every ? !l.thin : l.category === query.category) &&
      (needle === '' || l.name.toLowerCase().includes(needle)) &&
      l.chaos >= query.minChaos,
  );
  const compare = compareBy(query.sort, query.dir === 'asc' ? 1 : -1);
  const sorted = kept
    .map((line, i) => ({ line, i }))
    .sort((a, b) => {
      const order = compare(a.line, b.line);
      return order === 0 ? a.i - b.i : order;
    })
    .map((p) => p.line);
  return {
    categories: index.categories,
    matched: kept.length,
    rows: sorted.slice(query.offset, query.offset + query.limit).map(rowOf),
  };
};
