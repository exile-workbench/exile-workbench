// @layer unit. S4 R9, R10 / AC13: the drop key, drop and relax order (fast-check) and the droppable set.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CLASS_PRIOR } from '../constants.ts';
import type { KeyedStat, StatFilter } from '../types.ts';
import { dropKey, dropOrder, droppableSet, relaxOrder } from './drop-order.ts';

const SEED = 4_242_026;

const STAT_REFS = [
  '+#% to Chaos Resistance',
  '+#% to Fire Resistance',
  '+#% to Cold and Lightning Resistance',
  '+#% to all Elemental Resistances',
  '+# to Strength',
  '#% increased Stun Threshold',
  '+# to maximum Life',
] as const;

type StatSpec = {
  readonly statRef: string;
  readonly tradeId: string;
  readonly goodness: number | null;
  readonly sourceTiers: readonly (number | null)[];
  readonly depth: number | null;
};

const statOf = (spec: StatSpec): StatFilter => ({
  tradeIds: [spec.tradeId],
  text: spec.statRef,
  statRef: spec.statRef,
  tag: 'explicit',
  roll: { min: 1, max: null, dp: false, tradeInvert: false, goodness: spec.goodness },
  option: null,
  sourceTiers: spec.sourceTiers,
  hidden: false,
  disabled: false,
});

const arbSpec = (): fc.Arbitrary<StatSpec> =>
  fc.record({
    statRef: fc.constantFrom(...STAT_REFS),
    tradeId: fc.constantFrom('explicit.stat_1', 'implicit.stat_2', 'fractured.stat_3'),
    goodness: fc.constantFrom(null, -0, 0, 0.25, 0.5, 0.75, 1),
    sourceTiers: fc.array(fc.constantFrom(null, 0, 1, 2, 3, 4), { maxLength: 3 }),
    depth: fc.constantFrom(null, 1, 2, 4, 8, 12),
  });

/** S13 R22: the M1 key, the prior with no learned row. */
const priorOf =
  (depth: (stat: StatFilter) => number | null) =>
  (stat: StatFilter): KeyedStat => ({ key: dropKey(stat, depth(stat)), source: 'prior' });

const goodnessOf = (stat: StatFilter): number => stat.roll?.goodness ?? 0.5;

// Each property case builds fresh stats and a depth lookup over them, so nothing is shared between cases.
const caseOf = (
  specs: readonly StatSpec[],
): {
  readonly stats: readonly StatFilter[];
  readonly depth: (stat: StatFilter) => number | null;
  readonly keyOf: (stat: StatFilter) => number;
} => {
  const stats = specs.map((spec) => statOf(spec));
  const depthByStat = new Map(stats.map((stat, i) => [stat, specs[i]?.depth ?? null]));
  const depth = (stat: StatFilter): number | null => depthByStat.get(stat) ?? null;
  return { stats, depth, keyOf: (stat) => dropKey(stat, depth(stat)) };
};

/** Every adjacent pair is in key order, ties by goodness in `direction`, equal pairs in input order. */
const isOrdered = (
  sorted: readonly StatFilter[],
  stats: readonly StatFilter[],
  orders: {
    readonly keyOf: (stat: StatFilter) => number;
    readonly direction: 'ascending' | 'descending';
  },
): boolean =>
  sorted.every((stat, i) => {
    const next = sorted[i + 1];
    if (next === undefined) {
      return true;
    }
    const keyA = orders.keyOf(stat);
    const keyB = orders.keyOf(next);
    if (keyA !== keyB) {
      return keyA < keyB;
    }
    const sign = orders.direction === 'ascending' ? 1 : -1;
    const delta = sign * (goodnessOf(next) - goodnessOf(stat));
    return delta > 0 || (delta === 0 && stats.indexOf(stat) < stats.indexOf(next));
  });

const isPermutation = (sorted: readonly StatFilter[], stats: readonly StatFilter[]): boolean =>
  sorted.length === stats.length && stats.every((stat) => sorted.includes(stat));

describe('dropOrder', () => {
  it('any stat list is a permutation sorted by key then goodness ascending, stable, and relaxOrder equals it except goodness descending within a key', () => {
    fc.assert(
      fc.property(fc.array(arbSpec(), { maxLength: 12 }), (specs) => {
        const { stats, depth, keyOf } = caseOf(specs);
        const dropped = dropOrder(stats, priorOf(depth));
        const relaxed = relaxOrder(stats, priorOf(depth));

        expect(isPermutation(dropped, stats)).toBe(true);
        expect(isPermutation(relaxed, stats)).toBe(true);
        expect(isOrdered(dropped, stats, { keyOf, direction: 'ascending' })).toBe(true);
        expect(isOrdered(relaxed, stats, { keyOf, direction: 'descending' })).toBe(true);
        expect(relaxed.map(keyOf)).toEqual(dropped.map(keyOf));
      }),
      { seed: SEED, numRuns: 500 },
    );
  });

  it('a NaN goodness difference reads as 0, so the pair keeps its input order', () => {
    const { stats, depth } = caseOf([
      {
        statRef: '+# to maximum Life',
        tradeId: 'explicit.stat_1',
        goodness: Number.NaN,
        sourceTiers: [],
        depth: null,
      },
      {
        statRef: '+# to maximum Life',
        tradeId: 'explicit.stat_1',
        goodness: 0,
        sourceTiers: [],
        depth: null,
      },
    ]);

    expect(dropOrder(stats, priorOf(depth))).toEqual(stats);
    expect(relaxOrder(stats, priorOf(depth))).toEqual(stats);
  });
});

describe('dropKey', () => {
  it('is the class prior times the tier weight over the stat ref, case-insensitive', () => {
    const keys = STAT_REFS.map((statRef) =>
      dropKey(
        statOf({
          statRef: statRef.toUpperCase(),
          tradeId: 'explicit.stat_1',
          goodness: null,
          sourceTiers: [],
          depth: null,
        }),
        null,
      ),
    );
    const tiered = dropKey(
      statOf({
        statRef: '+# to maximum Life',
        tradeId: 'explicit.stat_1',
        goodness: null,
        sourceTiers: [1],
        depth: null,
      }),
      null,
    );

    expect(keys).toEqual([
      CLASS_PRIOR[0],
      CLASS_PRIOR[1],
      CLASS_PRIOR[1],
      CLASS_PRIOR[2],
      CLASS_PRIOR[3],
      CLASS_PRIOR[4],
      CLASS_PRIOR[5],
    ]);
    expect(tiered).toBe(CLASS_PRIOR[5] * 2.5);
  });
});

describe('droppableSet', () => {
  it('is the active stats in drop order minus identity stats', () => {
    const { stats, depth } = caseOf([
      {
        statRef: '+# to maximum Life',
        tradeId: 'explicit.stat_1',
        goodness: 0.5,
        sourceTiers: [],
        depth: null,
      },
      {
        statRef: '+#% to Fire Resistance',
        tradeId: 'explicit.stat_2',
        goodness: 0.5,
        sourceTiers: [],
        depth: null,
      },
      {
        statRef: '+# to Strength',
        tradeId: 'implicit.stat_3',
        goodness: 0.5,
        sourceTiers: [],
        depth: null,
      },
      {
        statRef: '+#% to Chaos Resistance',
        tradeId: 'explicit.stat_4',
        goodness: 0.5,
        sourceTiers: [],
        depth: null,
      },
    ]);

    expect(droppableSet(stats, priorOf(depth))).toEqual([stats[3], stats[1], stats[0]]);
  });
});
