// @layer unit. S4 Task 10: newRunState builds one fresh state per run, no state shared between runs.
import { describe, expect, it } from 'vitest';
import type { Poe2TierTable, StatFilter } from '../types.ts';
import { pseudoReaderOf } from '../oracle/pseudo-reader.ts';
import type { PseudoTables } from '../oracle/pseudo-tables.ts';
import { dropOrder } from '../rank/drop-order.ts';
import { newRunState } from './state.ts';

const statOf = (tradeId: string, state: 'on' | 'off'): StatFilter => ({
  tradeIds: [tradeId],
  text: tradeId,
  statRef: '+# to maximum Life',
  tag: 'explicit',
  roll: { min: 50, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: state === 'off',
});

const STATS = [
  statOf('explicit.stat_1', 'on'),
  statOf('explicit.stat_2', 'off'),
  statOf('explicit.stat_3', 'on'),
] as const;

const input = { stats: STATS, item: { baseType: 'Gold Ring' }, excludeListingIds: [] } as const;

describe('newRunState', () => {
  it('starts with the enabled stats active in input order, empty tape and caches, 0 spend, emptyStep and anchorStep -1', () => {
    const state = newRunState(input, { tierTable: null });

    expect(state.active).toEqual([STATS[0], STATS[2]]);
    expect(state.steps).toEqual([]);
    expect(state.rungs).toEqual([]);
    expect(state.answered.size).toBe(0);
    expect(state.fetched.size).toBe(0);
    expect(state.spend).toEqual({ searches: 0, fetches: 0 });
    expect(state.emptyStep).toBe(-1);
    expect(state.anchorStep).toBe(-1);
    expect(state.anchor).toBeNull();
    expect(state.dial).toBeNull();
    expect(state.refusalsWaited).toBe(0);
    expect(state.loweredMins).toBe(false);
    expect(state.floorMode).toBe(false);
    expect(state.tierFallback).toBeNull();
  });

  it('two runs share no array, map or counter', () => {
    const first = newRunState(input, { tierTable: null });
    const second = newRunState(input, { tierTable: null });
    first.spend.searches += 1;
    first.steps.push({
      index: 1,
      kind: 'strict',
      mods: 2,
      total: 0,
      dropped: null,
      softened: null,
      factor: null,
      verdict: null,
    });
    first.active.pop();
    first.droppedMods.push('a');

    expect(second.spend.searches).toBe(0);
    expect(second.steps).toEqual([]);
    expect(second.active).toHaveLength(2);
    expect(second.droppedMods).toEqual([]);
  });

  it('depthOf answers null without a tier table and reads the table with the input base type', () => {
    const table: Poe2TierTable = {
      entries: new Map([['1', [{ keys: ['ring'], weights: [100] }]]]),
      baseTags: new Map([['Gold Ring', ['ring']]]),
    };
    const [stat] = STATS;
    const amulet = { stats: STATS, item: { baseType: 'Gold Amulet' }, excludeListingIds: [] };

    expect(newRunState(input, { tierTable: null }).depthOf(stat)).toBeNull();
    expect(newRunState(input, { tierTable: table }).depthOf(stat)).toBe(1);
    expect(newRunState(amulet, { tierTable: table }).depthOf(stat)).toBeNull();
  });
});

describe('run state', () => {
  it("keyOf answers one KeyedStat per stat for the run, the same object for a relaxed copy's twin, and a learned row moves the stat in dropOrder", () => {
    const [first, , third] = STATS;
    const prior = newRunState(input, { tierTable: null });
    const learned = newRunState(input, {
      tierTable: null,
      liquidity: new Map([['explicit.stat_3', { ewma: 0.5, samples: 40 }]]),
    });
    const relaxed: StatFilter = { ...third, roll: null };

    expect(prior.keyOf(first)).toBe(prior.keyOf(first));
    expect(prior.keyOf(third)).toEqual({ key: prior.keyOf(first).key, source: 'prior' });
    expect(learned.keyOf(relaxed)).toEqual(learned.keyOf(third));
    expect(learned.keyOf(third).source).toBe('learned');
    expect(dropOrder(prior.active, prior.keyOf)).toEqual([first, third]);
    expect(dropOrder(learned.active, learned.keyOf)).toEqual([third, first]);
  });

  it("with pseudoTables the state holds the reader pseudoReaderOf builds over the run's stats, without them it holds null", () => {
    const total: StatFilter = {
      ...statOf('pseudo.pseudo_total_life', 'on'),
      statRef: '+# total maximum Life',
    };
    const tables: PseudoTables = {
      rules: [
        {
          pseudo: total.statRef,
          group: null,
          stats: [{ ref: '+# to maximum Life', multiplier: 1, required: false }],
        },
      ],
      statByRef: (ref) =>
        ref === '+# to maximum Life'
          ? [
              {
                ref,
                tradeIds: ['explicit.stat_1'],
                matchers: [{ text: '+# to maximum Life', negate: false }],
                inverted: false,
              },
            ]
          : [],
      elements: new Map(),
    };
    const stats = [total, ...STATS];
    const withTables = newRunState({ ...input, stats }, { tierTable: null, pseudoTables: tables });
    const expected = pseudoReaderOf(stats, tables);
    expect(withTables.pseudoReader?.folds).toEqual(expected.folds);
    expect(withTables.pseudoReader?.folds.has('pseudo.pseudo_total_life')).toBe(true);
    expect(newRunState({ ...input, stats }, { tierTable: null }).pseudoReader).toBeNull();
    expect([withTables.countOracle, withTables.oracleAnswered.size]).toEqual([null, 0]);
  });
});
