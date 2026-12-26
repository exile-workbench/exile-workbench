// @layer unit. S13 R29, R30: the oracle's fill over the droppable stats and its skip reasons in order.
import { describe, expect, it } from 'vitest';
import type { StatFilter } from '../types.ts';
import type { PseudoReader } from './listing-read.ts';
import { oracleFill, oracleSkip } from './fill.ts';

const stat = (...tradeIds: string[]): StatFilter => ({
  tradeIds,
  text: tradeIds.join(' + '),
  statRef: tradeIds[0] ?? '',
  tag: 'explicit',
  roll: null,
  option: null,
  sourceTiers: [],
  hidden: false,
  disabled: false,
});

const PSEUDO = 'pseudo.pseudo_total_life';
const folding = (): PseudoReader => ({
  folds: new Set([PSEUDO]),
  totalOf: () => null,
  flips: () => false,
});

describe('oracle fill', () => {
  it('the droppable stats with exactly one trade id, stripped, not item.*, of a hashed domain form the fill in drop order, a count-group stat, an item.* id and a pseudo id with no reader are left out, and the same pseudo id joins the fill when a reader double folds it', () => {
    // FoldableFillIds_Poe2_LeavesRuneAndPseudoTermsOutOfTheFill (`Poe2CountOracleTests.cs:86-98`), plus R29's cases.
    const droppable = [
      stat('explicit.stat_4220027924'),
      stat('rune.stat_2280525771'),
      stat(PSEUDO),
      stat('{div_by_100}desecrated.stat_1062208444'),
      stat('explicit.stat_1', 'explicit.stat_2'),
      stat('item.total_dps'),
      stat('fractured.stat_1671376347'),
    ];
    expect(oracleFill(droppable, null)).toEqual([
      'explicit.stat_4220027924',
      'desecrated.stat_1062208444',
      'fractured.stat_1671376347',
    ]);
    expect(oracleFill(droppable, folding())).toEqual([
      'explicit.stat_4220027924',
      PSEUDO,
      'desecrated.stat_1062208444',
      'fractured.stat_1671376347',
    ]);
  });
});

describe('oracle skips', () => {
  it('the skips come in the order budget, zero-market, fill<2, guess-not-foldable, each with the guess and spent 0, and a run with spend at budget minus 2 is not skipped for the budget', () => {
    const asked = {
      guess: 'explicit.stat_1',
      searches: 2,
      budget: 5,
      total: 4,
      fill: ['explicit.stat_1', 'explicit.stat_2'],
      background: false,
    };
    expect(oracleSkip(asked)).toBeNull();
    expect(oracleSkip({ ...asked, searches: 3 })).toBeNull();
    expect(oracleSkip({ ...asked, searches: 4, total: 0, fill: [] })).toBe('budget');
    expect(oracleSkip({ ...asked, total: 0, fill: [] })).toBe('zero-market');
    expect(oracleSkip({ ...asked, fill: ['explicit.stat_1'], guess: 'x' })).toBe('fill<2');
    expect(oracleSkip({ ...asked, guess: 'explicit.stat_9' })).toBe('guess-not-foldable');
  });

  it('M2 review A-W2: a background run skips background before every other reason, a click run is asked', () => {
    const asked = {
      guess: 'explicit.stat_1',
      searches: 2,
      budget: 5,
      total: 4,
      fill: ['explicit.stat_1', 'explicit.stat_2'],
      background: false,
    };
    expect(oracleSkip(asked)).toBeNull();
    expect(oracleSkip({ ...asked, background: true })).toBe('background');
    expect(oracleSkip({ ...asked, background: true, searches: 4, total: 0, fill: [] })).toBe(
      'background',
    );
  });
});
