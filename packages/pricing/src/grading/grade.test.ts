// @layer unit. S18 R24, R25, R33, R34, AC24, AC25, AC31, AC33: the bar, the buckets, the median, the category order, the worst list and the arms.
import { describe, expect, it } from 'vitest';
import { armOf, categoryGrades, compareArms, gradeOf, worstOf, type Pair } from './grade.ts';

/** A pair whose lnErr is exactly `lnErr`: truth 100, low 100 * e^lnErr. */
const pairAt = (lnErr: number, over: Partial<Pair> = {}): Pair => ({
  arm: 'rules-v1',
  source: 'vanish',
  checkId: 1,
  category: 'Rings',
  item: 'Doom Loop Ruby Ring',
  low: 100 * Math.exp(lnErr),
  truth: 100,
  ...over,
});

const LN2 = Math.LN2;

describe('gradeOf', () => {
  it('19 pairs answer decided false with n 19, 20 pairs of fixed lnErr values answer the hand median, shares and bucket counts, an lnErr of exactly ln 2 lands in over 2-4x, and categories order by n then name', () => {
    const nineteen = Array.from({ length: 19 }, () => pairAt(0));
    expect(gradeOf(nineteen, 20)).toEqual({ n: 19, decided: false });

    // 2 under >4x, 3 under 2-4x (one exactly -ln 2), 10 within, 3 over 2-4x (one exactly ln 2), 2 over >4x.
    const errs = [
      -3,
      -2 * LN2,
      -1,
      -LN2,
      -0.8,
      -0.5,
      -0.4,
      -0.3,
      -0.1,
      0,
      0.1,
      0.2,
      0.3,
      0.5,
      0.6,
      LN2,
      1,
      1.2,
      2 * LN2,
      3,
    ];
    const grade = gradeOf(
      errs.map((e, i) => pairAt(e, { checkId: i + 1 })),
      20,
    );
    expect(grade.decided).toBe(true);
    if (!grade.decided) {
      return;
    }
    expect(grade.n).toBe(20);
    // The middle two sorted values are 0 and 0.1: the median ratio is exp(0.05).
    expect(grade.median).toBeCloseTo(Math.exp(0.05), 10);
    expect(grade.within2x).toBeCloseTo(10 / 20, 10);
    expect(grade.under2x).toBeCloseTo(5 / 20, 10);
    expect(grade.over2x).toBeCloseTo(5 / 20, 10);
    expect(grade.buckets).toEqual({
      'under >4x': 2,
      'under 2-4x': 3,
      'within 2x': 10,
      'over 2-4x': 3,
      'over >4x': 2,
    });
    const exact = gradeOf([pairAt(LN2)], 1);
    expect(exact.decided && exact.buckets['over 2-4x']).toBe(1);

    const cats = categoryGrades(
      [
        pairAt(0, { category: 'Rings' }),
        pairAt(0, { category: 'Amulets' }),
        pairAt(0, { category: 'Boots' }),
        pairAt(0, { category: 'Boots' }),
        pairAt(0, { category: null }),
      ],
      20,
    );
    expect(cats.map((c) => [c.category, c.n])).toEqual([
      ['Boots', 2],
      ['(no category)', 1],
      ['Amulets', 1],
      ['Rings', 1],
    ]);
  });
});

describe('gradeOf beside chance', () => {
  const SHUFFLE = { runs: 1000, seed: 1, maxShare: 0.05 } as const;
  // Lows and truths over five orders of size, each low on its own truth.
  const tracked = Array.from({ length: 20 }, (_, i) => {
    const truth = 10 ** (i % 5);
    return pairAt(0, { checkId: i + 1, low: truth, truth });
  });

  it('a share within 2x that beats shuffled truths is decided with the shuffled share beside it', () => {
    const grade = gradeOf(tracked, 20, SHUFFLE);
    expect(grade).toMatchObject({
      decided: true,
      within2x: 1,
      chance: { score: 1, shuffledAtLeast: 0 },
    });
    // Four of the twenty truths fit each low.
    expect(grade.chance?.shuffled).toBeCloseTo(0.2, 1);
    expect(categoryGrades(tracked, 20, SHUFFLE)[0]?.chance).toEqual(grade.chance);
  });

  it('one price for every item prints its share beside the same shuffled share and no verdict', () => {
    const blind = tracked.map((p) => ({ ...p, low: 100 }));
    const grade = gradeOf(blind, 20, SHUFFLE);
    expect(Object.keys(grade)).toEqual(['n', 'decided', 'chance']);
    expect(grade).toMatchObject({ decided: false, chance: { score: 0.2, shuffledAtLeast: 1 } });
    expect(grade.chance?.shuffled).toBeCloseTo(0.2, 10);
    expect(gradeOf(blind, 20)).toMatchObject({ decided: true, within2x: 0.2 });
  });

  it("a pair stored under rule v1, with or without its rule's name, never joins rule v2's in one score", () => {
    const v2 = tracked.map((p) => ({ ...p, rule: 'truth-rule-v2' }));
    const [stored] = tracked;
    expect(stored).not.toHaveProperty('rule');
    expect(() => gradeOf([...v2, ...tracked.slice(0, 1)], 20)).toThrow(/two truth rules/);
    expect(() => categoryGrades([...v2, pairAt(0, { rule: 'truth-rule-v1' })], 99)).toThrow(
      /two truth rules/,
    );
    expect(gradeOf([...tracked, pairAt(0, { rule: 'truth-rule-v1' })], 99).n).toBe(21);
  });
});

describe('armOf', () => {
  it('rules_v 3, 4, null and the old arm order as old-pricer, rules-v-null, rules-v3, rules-v4 and a pooled grade never mixes two arms', () => {
    const arms = [armOf(4), armOf(3), armOf(null), armOf('old'), armOf(10)];
    expect(arms.toSorted(compareArms)).toEqual([
      'old-pricer',
      'rules-v-null',
      'rules-v3',
      'rules-v4',
      'rules-v10',
    ]);
    expect(() => gradeOf([pairAt(0), pairAt(0, { arm: 'rules-v2' })], 1)).toThrow(/two arms/);
  });
});

describe('worstOf', () => {
  it('up to worst rows by absolute lnErr, ties by check id', () => {
    const pairs = [
      pairAt(0.1, { checkId: 1 }),
      pairAt(-2, { checkId: 2 }),
      pairAt(2, { checkId: 3 }),
      pairAt(0.5, { checkId: 4 }),
    ];
    const worst = worstOf(pairs, 3);
    expect(worst.map((w) => w.checkId)).toEqual([2, 3, 4]);
    expect(worst[0]?.ratio).toBeCloseTo(Math.exp(-2), 10);
  });
});
