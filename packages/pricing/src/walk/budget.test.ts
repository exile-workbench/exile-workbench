// @layer unit. S4 R11: the search budget is 10 while the droppable set is empty and 5 otherwise.
import { describe, expect, it } from 'vitest';
import { MAX_SEARCHES, MAX_SEARCHES_IDENTITY } from '../constants.ts';
import type { StatFilter } from '../types.ts';
import { budgetNow } from './budget.ts';
import { newRunState } from './state.ts';

const statOf = (tradeId: string): StatFilter => ({
  tradeIds: [tradeId],
  text: tradeId,
  statRef: '+# to maximum Life',
  tag: tradeId.split('.')[0] ?? '',
  roll: { min: 50, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
});

const IMPLICIT = statOf('implicit.stat_1');
const FRACTURED = statOf('fractured.stat_2');
const EXPLICIT = statOf('explicit.stat_3');

const stateOf = (stats: readonly StatFilter[]) =>
  newRunState({ stats, item: { baseType: null }, excludeListingIds: [] }, { tierTable: null });

describe('budget', () => {
  it('is 10 while the droppable set is empty and 5 otherwise, re-read at each decision', () => {
    expect(MAX_SEARCHES_IDENTITY).toBe(10);
    expect(MAX_SEARCHES).toBe(5);

    const state = stateOf([IMPLICIT, EXPLICIT, FRACTURED]);
    expect(budgetNow(state)).toBe(5);

    state.active = state.active.filter((stat) => stat !== EXPLICIT);
    expect(budgetNow(state)).toBe(10);

    state.active = [...state.active, EXPLICIT];
    expect(budgetNow(state)).toBe(5);
  });

  it('S12b R18: a background run never goes past the searches it may send in all, its sweeps counted, and an uncapped one keeps 5 and 10', () => {
    const state = { ...stateOf([IMPLICIT, FRACTURED]), maxSearches: 7 };
    expect(budgetNow(state)).toBe(7);
    state.sweep.searches = 2;
    expect(budgetNow(state)).toBe(5);
    expect(budgetNow({ ...stateOf([EXPLICIT]), maxSearches: 7 })).toBe(5);
    expect(budgetNow({ ...stateOf([IMPLICIT]), maxSearches: Infinity })).toBe(10);
  });

  it("S4 R13: the held rolls' own retry is beside the 5, the 10 and a caller's limit, and inside what a background run may send in all", () => {
    expect(budgetNow({ ...stateOf([EXPLICIT]), heldSearches: 1 })).toBe(6);
    expect(budgetNow({ ...stateOf([IMPLICIT]), heldSearches: 1 })).toBe(11);
    const limited = { ...stateOf([IMPLICIT]), heldSearches: 1, maxSearches: 7 } as const;
    expect(budgetNow(limited)).toBe(8);
    expect(budgetNow({ ...limited, background: true })).toBe(7);
  });

  it('is 10 for a run of identity stats only and for no active stat', () => {
    expect(budgetNow(stateOf([IMPLICIT, FRACTURED]))).toBe(10);
    expect(budgetNow(stateOf([]))).toBe(10);
  });
});
