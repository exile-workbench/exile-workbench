// @layer unit. S18 R31-R34, AC29-AC33: rule v2's vanish truth over recorded page pairs, its score on shuffled labels, its verdict and its pools.
import { describe, expect, it } from 'vitest';
import { ChaosSchema, type Chaos } from '@exile-workbench/contracts';
import recorded from './fixtures/repeat-pages.json' with { type: 'json' };
import { vanishPairs, type GradedCheck } from './pairs.ts';
import {
  decidedAsks,
  pageGradeOf,
  pageScore,
  repeatPairs,
  worstPages,
  type PagePair,
  type RepeatIn,
} from './repeats.ts';

const HOUR = 3_600_000;
const RULE = { id: 'truth-rule-v2' } as const;
const SHUFFLE = { runs: 1000, seed: 1, maxShare: 0.05 } as const;

type Recorded = (typeof recorded)['pushedOff'] | (typeof recorded)['largerThanPage'];

const chaos = (amount: number): Chaos => ChaosSchema.parse(amount);

/** The recorded pair as the store hands it: `p<rank>` of the first page, `new` for an ask only the later page holds. */
const pagesOf = (r: Recorded) => ({
  asks: r.asks.map(([rank, amount]): readonly [string, Chaos] => [
    `p${String(rank)}`,
    chaos(amount ?? 0),
  ]),
  page: Array.from({ length: r.pageSize }, (_, i) => `p${String(i)}`),
  later: r.later.map((rank, i) => (rank < 0 ? `new${String(i)}` : `p${String(rank)}`)),
  whole: false,
});

const priced = (asks: readonly (readonly [string, number | null])[]) =>
  asks.map(([id, amount]) => [id, amount === null ? null : chaos(amount)] as const);

const check = (over: Partial<GradedCheck> = {}): GradedCheck => ({
  id: 1,
  ts: 1,
  itemText: 'Item Class: Rings\nRarity: Rare\nDoom Loop\nRuby Ring\n--------\nItem Level: 80',
  category: 'Ring',
  rulesV: 2,
  low: 10,
  rateDivine: 150,
  rateExalted: 2,
  modVector: '[]',
  ...over,
});

const page = (
  low: number,
  asks: readonly (readonly [number, boolean])[],
  over: Partial<PagePair> = {},
): PagePair => ({
  rule: RULE.id,
  arm: 'rules-v2',
  checkId: 1,
  category: 'Ring',
  item: 'Doom Loop Ruby Ring',
  low,
  asks: asks.map(([amount, gone]) => ({ chaos: chaos(amount), gone })),
  ...over,
});

/** Every way `k` of `n` asks can be the ones that vanished. */
const labelsOf = (n: number, k: number): readonly (readonly boolean[])[] => {
  if (n === 0) {
    return k === 0 ? [[]] : [];
  }
  return [
    ...labelsOf(n - 1, k).map((rest) => [false, ...rest]),
    ...(k > 0 ? labelsOf(n - 1, k - 1).map((rest) => [true, ...rest]) : []),
  ];
};

const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('decidedAsks', () => {
  it('on a recorded market larger than its page an ask is gone only when the later page reaches two dearer asks past its price', () => {
    const { largerThanPage: r } = recorded;
    expect(r.laterTotal).toBeGreaterThan(r.later.length);
    const decided = decidedAsks(pagesOf(r));
    expect(decided).toHaveLength(18);
    expect(decided.filter((a) => a.gone)).toHaveLength(11);
  });

  it('on a recorded page whose asks only moved within one price, eight absent asks are not gone: four of them were listed again later', () => {
    const { pushedOff: r } = recorded;
    const pages = pagesOf(r);
    const absent = pages.asks.map(([id]) => id).filter((id) => !pages.later.includes(id));
    expect(absent).toHaveLength(8);
    expect(r.listedAfter.every((rank) => absent.includes(`p${String(rank)}`))).toBe(true);
    expect(r.listedAfter).toHaveLength(4);
    expect(decidedAsks(pages).filter((a) => a.gone)).toEqual([]);
  });

  const FOUR = priced([
    ['a', 1],
    ['b', 2],
    ['c', 3],
    ['d', 4],
  ]);
  const page = ['a', 'b', 'c', 'd', 'e'] as const;
  const later = (ids: readonly string[], whole = { whole: false }) =>
    decidedAsks({ asks: FOUR, page, later: ids, ...whole });

  it('a dearer ask repriced to the top of a cut-off page is no proof that the page reached the prices it lacks', () => {
    expect(later(['d', 'x1', 'x2', 'x3'])).toEqual([]);
    expect(later(['x1', 'd', 'e', 'x2']).map((a) => [a.chaos, a.gone])).toEqual([
      [1, true],
      [2, true],
      [3, true],
    ]);
  });

  it('two dearer witnesses that stand before a still-listed ask at or under the price decide nothing', () => {
    expect(later(['c', 'd', 'a', 'x1'])).toEqual([]);
    expect(later(['c', 'a', 'd', 'e']).map((a) => [a.chaos, a.gone])).toEqual([
      [1, false],
      [2, true],
      [3, false],
    ]);
  });

  it('a later page that holds the whole market needs no witness', () => {
    expect(later(['d'], { whole: true }).map((a) => a.gone)).toEqual([true, true, true, false]);
  });

  it('an ask at no price, at 0 or off the page takes no part', () => {
    const asks = priced([
      ['a', 0],
      ['b', null],
      ['c', 3],
      ['elsewhere', 1],
    ]);
    expect(decidedAsks({ asks, page, later: ['x'], whole: true })).toEqual([
      { chaos: 3, gone: true },
    ]);
  });
});

describe('repeatPairs', () => {
  const row = (over: Partial<RepeatIn> = {}): RepeatIn => ({
    check: check(),
    body: 'body',
    asks: JSON.stringify([
      ['a', 5],
      ['b', 20],
      ['c', 30],
    ]),
    pageTs: 10 * HOUR,
    page: '["a","b","c"]',
    laterTs: 20 * HOUR,
    later: '["b","c"]',
    laterWhole: true,
    ...over,
  });

  it('a repeated search makes one pair, and a check counts noSearch, notRepeated, overlap, uniform or oneSided by what its page lacks', () => {
    const out = repeatPairs(
      [
        row({ check: check({ id: 7 }), pageTs: 20 * HOUR, laterTs: 30 * HOUR }),
        row({ check: check({ id: 2 }), pageTs: 19 * HOUR, laterTs: 30 * HOUR }),
        row(),
        row({ check: check({ id: 3, rulesV: 1 }) }),
        row({ check: check({ id: 4 }), body: null, pageTs: null, page: null, laterTs: null }),
        row({ check: check({ id: 5 }), body: 'b5', laterTs: null, later: null }),
        row({ check: check({ id: 6 }), body: 'b6', later: '["a","b","c"]' }),
        row({ check: check({ id: 8, low: 35 }), body: 'b8' }),
      ],
      RULE,
    );
    expect(out.pairs.map((p) => [p.checkId, p.arm, p.rule])).toEqual([
      [1, 'rules-v2', 'truth-rule-v2'],
      [3, 'rules-v1', 'truth-rule-v2'],
      [7, 'rules-v2', 'truth-rule-v2'],
    ]);
    expect(out.pairs[0]).toEqual(
      page(10, [
        [5, true],
        [20, false],
        [30, false],
      ]),
    );
    expect(out.counts).toEqual({
      noSearch: 1,
      notRepeated: 1,
      overlap: 1,
      uniform: 1,
      oneSided: 1,
    });
  });

  it('a page column that is not the JSON our loader writes throws, never an empty page', () => {
    expect(() => repeatPairs([row({ asks: '{}' })], RULE)).toThrow(/CheckAsks/);
  });
});

describe('pageScore', () => {
  const PRICES = [10, 12, 14, 16, 20, 25, 30, 40, 60, 100] as const;
  const LABELS = labelsOf(PRICES.length, 3);
  const pageAt = (low: number, gone: readonly boolean[]): PagePair =>
    page(
      low,
      PRICES.map((amount, i) => [amount, gone[i] === true]),
    );

  it('over every labelling of a page a headline moved up gains nothing, where the median vanished ask of rule v1 rewards it', () => {
    const v2 = (low: number): number => mean(LABELS.map((gone) => pageScore([pageAt(low, gone)])));
    expect(LABELS).toHaveLength(120);
    expect(v2(12)).toBeCloseTo(0, 12);
    expect(v2(25)).toBeCloseTo(0, 12);

    const v1 = (low: number): number =>
      mean(
        LABELS.map((gone) => {
          const c = check({ low });
          const rows = PRICES.filter((_, i) => gone[i] === true).map((askChaos) => ({
            priorCheckId: 1,
            modVector: '[]',
            askChaos,
            check: c,
          }));
          return Math.abs(Math.log(low / (vanishPairs(rows).pairs[0]?.truth ?? 0)));
        }),
      );
    expect(v1(12) - v1(25)).toBeGreaterThan(0.25);
  });

  it('is 1 when all up to our answer vanished and nothing dearer did, and falls when the answer moves either way', () => {
    const gone = PRICES.map((amount) => amount <= 16);
    expect(pageScore([pageAt(16, gone)])).toBe(1);
    expect(pageScore([pageAt(40, gone)])).toBeCloseTo(0.5, 12);
    expect(pageScore([pageAt(10, gone)])).toBeCloseTo(1 - 3 / 9, 12);
    expect(pageScore([pageAt(5, gone)])).toBe(0);
  });

  it('weighs a page by both of its sides', () => {
    const wide = page(10, [
      [5, true],
      [6, true],
      [20, false],
      [30, false],
    ]);
    const narrow = page(10, [
      [5, false],
      [20, true],
    ]);
    // Weights 2*2/4 = 1 and 1*1/2 = 0.5, gaps 1 and -1.
    expect(pageScore([wide, narrow])).toBeCloseTo((1 - 0.5) / 1.5, 12);
  });
});

describe('pageGradeOf', () => {
  const selling = Array.from({ length: 20 }, (_, i) =>
    page(
      10,
      [
        [8, true],
        [10, true],
        [20, false],
        [40, false],
        [90, false],
      ],
      { checkId: i + 1 },
    ),
  );
  const random = selling.map((p, i) => ({
    ...p,
    asks: p.asks.map((a, j) => ({ ...a, gone: j === i % 5 })),
  }));

  it('a score that beats its shuffles is decided with the shuffled score beside it and the asks by price level', () => {
    const grade = pageGradeOf(selling, 20, SHUFFLE);
    expect(grade).toMatchObject({
      n: 20,
      decided: true,
      chance: { score: 1, shuffledAtLeast: 0 },
      levels: {
        'up to 1x': { asks: 40, vanished: 40 },
        '1-2x': { asks: 20, vanished: 0 },
        '2-4x': { asks: 20, vanished: 0 },
        'over 4x': { asks: 20, vanished: 0 },
      },
    });
    expect(Math.abs(grade.chance?.shuffled ?? 1)).toBeLessThan(0.02);
    expect(pageGradeOf(selling, 20, SHUFFLE)).toEqual(grade);
  });

  it('a score its shuffles reach prints both scores and no verdict, and under the bar only the count prints', () => {
    const grade = pageGradeOf(random, 20, SHUFFLE);
    expect(Object.keys(grade)).toEqual(['n', 'decided', 'chance']);
    expect(grade.decided).toBe(false);
    expect(grade.chance?.score).toBeCloseTo(0, 12);
    expect(grade.chance?.shuffledAtLeast).toBeGreaterThan(0.3);
    expect(pageGradeOf(selling.slice(1), 20, SHUFFLE)).toEqual({ n: 19, decided: false });
  });

  it('pages of two truth rules or two arms never make one score', () => {
    const [first, ...rest] = selling;
    const mixed = (over: Partial<PagePair>) => [...rest, page(10, [], { ...first, ...over })];
    expect(() => pageGradeOf(mixed({ rule: 'truth-rule-v3' }), 20, SHUFFLE)).toThrow(
      /two truth rules/,
    );
    expect(() => pageGradeOf(mixed({ arm: 'rules-v3' }), 20, SHUFFLE)).toThrow(/two arms/);
  });
});

describe('worstPages', () => {
  it('lists the pages that speak most against our answer first, ties by check id', () => {
    const against = page(
      10,
      [
        [5, false],
        [20, true],
      ],
      { checkId: 9 },
    );
    const agrees = page(10, [
      [5, true],
      [20, false],
    ]);
    const rows = worstPages([{ ...agrees, checkId: 3 }, agrees, against], 2);
    expect(rows.map((r) => r.checkId)).toEqual([9, 1]);
    expect(rows[0]).toMatchObject({
      upToLow: { asks: 1, vanished: 0 },
      overLow: { asks: 1, vanished: 1 },
    });
  });
});
