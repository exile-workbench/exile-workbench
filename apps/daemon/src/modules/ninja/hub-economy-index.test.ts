// @layer unit. S15c Task 3 (R4 to R11): the pure Economy index over stored passes.
// S15c AC4, S15c AC5, S15c AC6, S15c AC7, S15c AC8, S15c AC9, S15c AC10, S15c AC11, S15c AC12, S15c AC13 (R4 to R11).
import {
  EconomyQuerySchema,
  NinjaPriceTableSchema,
  type EconomyQuery,
  type NinjaPriceTable,
} from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildEconomyIndex,
  economyLinesOf,
  ECONOMY_WINDOW_MS,
  fillEconomy,
  windowOf,
  type EconomyIndex,
} from './hub-economy-index.ts';

const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
const DIVINE_CHAOS = 100;

type LineIn = { readonly type: string; readonly divines: number; readonly thin?: boolean };
type UniqueIn = LineIn & { readonly variant: string | null };

const lineOut = (l: LineIn): Record<string, unknown> => ({
  type: l.type,
  divines: l.divines,
  chaos: l.divines * DIVINE_CHAOS,
  thin: l.thin ?? false,
});

const tableOf = (
  lines: Readonly<Record<string, LineIn>>,
  uniques: Readonly<Record<string, readonly UniqueIn[]>> = {},
): NinjaPriceTable =>
  NinjaPriceTableSchema.parse({
    v: 2,
    divineChaos: DIVINE_CHAOS,
    exaltedPerDivine: 200,
    exaltedChaos: 0.5,
    byTradeId: { chaos: 1, divine: DIVINE_CHAOS, exalted: 0.5 },
    lines: Object.fromEntries(Object.entries(lines).map(([name, l]) => [name, lineOut(l)])),
    readTypes: [],
    currencySha256: SHA,
    uniques: Object.fromEntries(
      Object.entries(uniques).map(([name, ls]) => [
        name,
        ls.map((l) => ({ ...lineOut(l), variant: l.variant, listingCount: 12 })),
      ]),
    ),
  });

const query = (over: Readonly<Record<string, unknown>> = {}): EconomyQuery =>
  EconomyQuerySchema.parse(over);

type IndexLine = EconomyIndex['lines'][number];

const indexLine = (over: Partial<IndexLine> & { readonly name: string }): IndexLine => ({
  category: 'Currency',
  variant: null,
  divines: 1,
  chaos: 100,
  thin: false,
  series: [],
  last7Pct: null,
  ...over,
});

const indexOf = (lines: readonly IndexLine[]): EconomyIndex => ({
  lines,
  categories: [],
  divineChaos: DIVINE_CHAOS,
  exaltedChaos: 0.5,
});

const names = (rows: readonly { readonly name: string }[]): string[] => rows.map((r) => r.name);

describe('economyLinesOf', () => {
  it("answers the exchange lines in key order then each uniques name's lines with their variant, and the first of two lines with one key wins", () => {
    const table = tableOf(
      {
        'Orb of Alchemy': { type: 'Currency', divines: 0.01 },
        'Iron Rune': { type: 'Runes', divines: 0.02 },
      },
      {
        Astramentis: [
          { type: 'UniqueAccessories', variant: 'Onyx Amulet', divines: 5 },
          { type: 'UniqueAccessories', variant: 'Onyx Amulet', divines: 6 },
          { type: 'UniqueAccessories', variant: null, divines: 7, thin: true },
        ],
        Ingenuity: [{ type: 'UniqueAccessories', variant: 'Ruby Ring', divines: 3 }],
      },
    );
    expect(economyLinesOf(table)).toEqual([
      {
        category: 'Currency',
        name: 'Orb of Alchemy',
        variant: null,
        divines: 0.01,
        chaos: 1,
        thin: false,
      },
      { category: 'Runes', name: 'Iron Rune', variant: null, divines: 0.02, chaos: 2, thin: false },
      {
        category: 'UniqueAccessories',
        name: 'Astramentis',
        variant: 'Onyx Amulet',
        divines: 5,
        chaos: 500,
        thin: false,
      },
      {
        category: 'UniqueAccessories',
        name: 'Astramentis',
        variant: null,
        divines: 7,
        chaos: 700,
        thin: true,
      },
      {
        category: 'UniqueAccessories',
        name: 'Ingenuity',
        variant: 'Ruby Ring',
        divines: 3,
        chaos: 300,
        thin: false,
      },
    ]);
  });

  it('a v1 table parsed with uniques {} answers its lines alone', () => {
    const v1 = NinjaPriceTableSchema.parse({
      v: 1,
      divineChaos: DIVINE_CHAOS,
      exaltedPerDivine: 200,
      exaltedChaos: 0.5,
      byTradeId: { chaos: 1, divine: DIVINE_CHAOS, exalted: 0.5 },
      lines: { 'Chaos Orb': { type: 'Currency', divines: 0.01, chaos: 1, thin: false } },
      readTypes: ['Currency'],
      currencySha256: SHA,
    });
    expect(v1.uniques).toEqual({});
    expect(economyLinesOf(v1)).toEqual([
      {
        category: 'Currency',
        name: 'Chaos Orb',
        variant: null,
        divines: 0.01,
        chaos: 1,
        thin: false,
      },
    ]);
  });
});

describe('buildEconomyIndex', () => {
  it('prices of 2, absent, 3 and 1 divines give the series 0, null, 50, -50 and last7Pct -50, and one priced pass gives a null last7Pct', () => {
    const lone = { type: 'Currency', divines: 4 };
    const window = [
      { id: 1, ts: 10, table: tableOf({ 'Chaos Orb': { type: 'Currency', divines: 2 } }) },
      { id: 2, ts: 20, table: tableOf({}) },
      { id: 3, ts: 30, table: tableOf({ 'Chaos Orb': { type: 'Currency', divines: 3 } }) },
      {
        id: 4,
        ts: 40,
        table: tableOf({ 'Chaos Orb': { type: 'Currency', divines: 1 }, Lone: lone }),
      },
    ];
    const index = buildEconomyIndex(window);
    expect(index?.lines.map((l) => [l.name, l.series, l.last7Pct])).toEqual([
      ['Chaos Orb', [0, null, 50, -50], -50],
      ['Lone', [null, null, null, 0], null],
    ]);
    expect(index?.divineChaos).toBe(DIVINE_CHAOS);
    expect(index?.exaltedChaos).toBe(0.5);
  });

  it('a null table in the middle is a null point in every series and a null newest table answers null', () => {
    const t = tableOf({ A: { type: 'Currency', divines: 1 }, B: { type: 'Runes', divines: 2 } });
    const index = buildEconomyIndex([
      { id: 1, ts: 10, table: t },
      { id: 2, ts: 20, table: null },
      { id: 3, ts: 30, table: t },
    ]);
    expect(index?.lines.map((l) => l.series)).toEqual([
      [0, null, 0],
      [0, null, 0],
    ]);
    expect(
      buildEconomyIndex([
        { id: 1, ts: 10, table: t },
        { id: 2, ts: 20, table: null },
      ]),
    ).toBeNull();
    expect(buildEconomyIndex([])).toBeNull();
  });

  it('categories list Currency 3 lines 1 thin then Runes 2 lines 0 thin in first-appearance order', () => {
    const index = buildEconomyIndex([
      {
        id: 1,
        ts: 10,
        table: tableOf({
          a: { type: 'Currency', divines: 1 },
          b: { type: 'Runes', divines: 1 },
          c: { type: 'Currency', divines: 1 },
          d: { type: 'Currency', divines: 1, thin: true },
          e: { type: 'Runes', divines: 1 },
        }),
      },
    ]);
    expect(index?.categories).toEqual([
      { category: 'Currency', lines: 3, thin: 1 },
      { category: 'Runes', lines: 2, thin: 0 },
    ]);
  });
});

describe('fillEconomy', () => {
  it('every block leaves the thin line out and a named block answers it', () => {
    const index = indexOf([
      indexLine({ name: 'Kept' }),
      indexLine({ name: 'Thin', thin: true }),
      indexLine({ name: 'Rune', category: 'Runes' }),
    ]);
    expect(names(fillEconomy(index, query()).rows)).toEqual(['Kept', 'Rune']);
    expect(names(fillEconomy(index, query({ category: 'all' })).rows)).toEqual(['Kept', 'Rune']);
    const named = fillEconomy(index, query({ category: 'Currency' }));
    expect(names(named.rows)).toEqual(['Kept', 'Thin']);
    expect(named.matched).toBe(2);
  });

  it('q orb matches Chaos Orb and Orb of Alchemy, and minChaos 5 keeps 5 and drops 4.99', () => {
    const index = indexOf([
      indexLine({ name: 'Chaos Orb', chaos: 1 }),
      indexLine({ name: 'Orb of Alchemy', chaos: 2 }),
      indexLine({ name: 'Iron Rune', chaos: 3 }),
    ]);
    expect(names(fillEconomy(index, query({ q: 'ORB', sort: 'name', dir: 'asc' })).rows)).toEqual([
      'Chaos Orb',
      'Orb of Alchemy',
    ]);
    const floor = indexOf([
      indexLine({ name: 'Five', chaos: 5 }),
      indexLine({ name: 'Under', chaos: 4.99 }),
    ]);
    const floored = fillEconomy(floor, query({ minChaos: '5' }));
    expect(names(floored.rows)).toEqual(['Five']);
    expect(floored.matched).toBe(1);
  });

  it('offset 200 limit 100 over 250 kept lines answers 50 rows with matched 250 and offset 300 answers none', () => {
    const index = indexOf(
      Array.from({ length: 250 }, (_, i) => indexLine({ name: `L${String(i)}`, chaos: 1000 - i })),
    );
    const page = fillEconomy(index, query({ offset: '200', limit: '100' }));
    expect(page.matched).toBe(250);
    expect(page.rows).toHaveLength(50);
    expect(page.rows[0]?.name).toBe('L200');
    const past = fillEconomy(index, query({ offset: '300', limit: '100' }));
    expect(past).toMatchObject({ matched: 250, rows: [] });
  });

  it('last7 sorts a null after every known value in both directions and a chaos tie keeps its index order', () => {
    const index = indexOf([
      indexLine({ name: 'none', last7Pct: null }),
      indexLine({ name: 'down', last7Pct: -5 }),
      indexLine({ name: 'up', last7Pct: 9 }),
    ]);
    expect(names(fillEconomy(index, query({ sort: 'last7', dir: 'desc' })).rows)).toEqual([
      'up',
      'down',
      'none',
    ]);
    expect(names(fillEconomy(index, query({ sort: 'last7', dir: 'asc' })).rows)).toEqual([
      'down',
      'up',
      'none',
    ]);
    const ties = indexOf([
      indexLine({ name: 'first', chaos: 7 }),
      indexLine({ name: 'dear', chaos: 9 }),
      indexLine({ name: 'second', chaos: 7 }),
    ]);
    expect(names(fillEconomy(ties, query({ sort: 'chaos', dir: 'desc' })).rows)).toEqual([
      'dear',
      'first',
      'second',
    ]);
    expect(names(fillEconomy(ties, query({ sort: 'chaos', dir: 'asc' })).rows)).toEqual([
      'first',
      'second',
      'dear',
    ]);
  });

  it('name asc puts A and a in their index order before b', () => {
    const index = indexOf([
      indexLine({ name: 'A' }),
      indexLine({ name: 'b' }),
      indexLine({ name: 'a' }),
    ]);
    expect(names(fillEconomy(index, query({ sort: 'name', dir: 'asc' })).rows)).toEqual([
      'A',
      'a',
      'b',
    ]);
    expect(fillEconomy(index, query({ sort: 'name', dir: 'asc' })).rows[0]).toEqual({
      category: 'Currency',
      name: 'A',
      variant: null,
      chaos: 100,
      last7Pct: null,
      series: [],
      thin: false,
    });
  });
});

describe('windowOf', () => {
  it('keeps the rows whose ts is at least the newest ts minus 604800000 oldest first', () => {
    const newest = 2_000_000_000_000;
    expect(ECONOMY_WINDOW_MS).toBe(604_800_000);
    expect(
      windowOf([
        { id: 9, ts: newest },
        { id: 8, ts: newest - 3_600_000 },
        { id: 7, ts: newest - ECONOMY_WINDOW_MS },
        { id: 6, ts: newest - ECONOMY_WINDOW_MS - 1 },
      ]),
    ).toEqual([7, 8, 9]);
    expect(windowOf([])).toEqual([]);
  });
});
