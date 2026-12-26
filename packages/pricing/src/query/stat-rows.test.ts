// @layer unit. S4 Task 8 (R4): the sent stat rows of a search body, `Poe2TradeRequest.cs:253-400`.
import { describe, expect, it } from 'vitest';
import type { StatFilter } from '../types.ts';
import { statRows, type StatRows } from './stat-rows.ts';

type Roll = NonNullable<StatFilter['roll']>;

const roll = (over: Partial<Roll> = {}): Roll => ({
  min: 10,
  max: null,
  dp: false,
  tradeInvert: false,
  goodness: null,
  ...over,
});

const stat = (over: Partial<StatFilter> = {}): StatFilter => ({
  tradeIds: ['explicit.stat_1'],
  text: '+# to maximum Life',
  statRef: '+# to maximum Life',
  tag: 'explicit',
  roll: roll(),
  option: null,
  sourceTiers: [],
  hidden: false,
  disabled: false,
  ...over,
});

const rowsOf = (stats: readonly StatFilter[]): StatRows => {
  const result = statRows(stats);
  if (!result.ok) {
    throw new Error(result.error.error);
  }
  return result.value;
};

const errorOf = (stats: readonly StatFilter[]): string => {
  const result = statRows(stats);
  if (result.ok) {
    throw new Error('expected not-ported');
  }
  expect(result.error.kind).toBe('not-ported');
  return result.error.error;
};

describe('statRows', () => {
  it('writes an ordinary stat with its option in the id, an open end left out', () => {
    const rows = rowsOf([
      stat({ tradeIds: ['explicit.stat_1'], roll: roll({ min: 7, max: null }) }),
      stat({ tradeIds: ['explicit.stat_2'], roll: roll({ min: null, max: 9 }), option: 3 }),
      stat({ tradeIds: ['explicit.stat_3'], roll: null }),
    ]);
    expect(JSON.stringify(rows.and)).toBe(
      JSON.stringify([
        { id: 'explicit.stat_1', value: { min: 7 }, disabled: false },
        { id: 'explicit.stat_2|3', value: { max: 9 }, disabled: false },
        { id: 'explicit.stat_3', value: {}, disabled: false },
      ]),
    );
    expect(rows.groups).toEqual([]);
    expect(rows.filterWrites).toEqual([]);
  });

  it('swaps and negates an inverted roll', () => {
    const rows = rowsOf([stat({ roll: roll({ min: 5, max: 12, tradeInvert: true }) })]);
    expect(JSON.stringify(rows.and[0]?.value)).toBe(JSON.stringify({ min: -12, max: -5 }));
    const open = rowsOf([stat({ roll: roll({ min: 5, max: null, tradeInvert: true }) })]);
    expect(JSON.stringify(open.and[0]?.value)).toBe(JSON.stringify({ max: -5 }));
  });

  it('leaves out a hidden or disabled row and a row without a trade id', () => {
    const rows = rowsOf([
      stat({ hidden: true }),
      stat({ disabled: true }),
      stat({ tradeIds: [] }),
      stat({ tradeIds: ['item.not_a_row'], hidden: true }),
    ]);
    expect(rows).toEqual({ and: [], groups: [], filterWrites: [] });
  });

  it('writes a stat with several ids as a count group after the sent-loop groups', () => {
    const rows = rowsOf([
      stat({ tradeIds: ['explicit.stat_8', 'explicit.stat_9'], roll: roll({ min: 128 }) }),
      stat({ tradeIds: ['item.has_empty_modifier'], roll: null, option: 1 }),
    ]);
    expect(JSON.stringify(rows.groups)).toBe(
      JSON.stringify([
        {
          type: 'count',
          value: { min: 1, max: 1 },
          disabled: false,
          filters: [
            { id: 'pseudo.pseudo_number_of_empty_prefix_mods', value: {}, disabled: false },
          ],
        },
        {
          type: 'count',
          value: { min: 1 },
          disabled: false,
          filters: [
            { id: 'explicit.stat_8', value: { min: 128 }, disabled: false },
            { id: 'explicit.stat_9', value: { min: 128 }, disabled: false },
          ],
        },
      ]),
    );
  });

  it('writes a property row as equipment filter writes, an open end assigned undefined', () => {
    const rows = rowsOf([
      stat({ tradeIds: ['item.armour'], roll: roll({ min: 100, max: null }) }),
      stat({ tradeIds: ['item.reload_time'], roll: roll({ min: 1, max: 2, tradeInvert: true }) }),
      stat({ tradeIds: ['item.map_pack_size'], roll: roll({ min: 20, max: 30 }) }),
    ]);
    expect(rows.filterWrites).toEqual([
      { group: 'equipment_filters', key: 'ar', end: 'min', value: 100 },
      { group: 'equipment_filters', key: 'ar', end: 'max', value: null },
      { group: 'equipment_filters', key: 'reload_time', end: 'min', value: 1 },
      { group: 'equipment_filters', key: 'reload_time', end: 'max', value: 2 },
      { group: 'map_filters', key: 'map_packsize', end: 'min', value: 20 },
    ]);
    expect(rows.and).toEqual([]);
  });

  it('adds the elemental not group of the two elements not kept, none for any element', () => {
    const fireKept = rowsOf([stat({ tradeIds: ['item.elemental_dps'], option: 1 })]);
    expect(fireKept.groups).toHaveLength(1);
    const group = fireKept.groups[0];
    expect(group?.type).toBe('not');
    const ids = group?.filters.map((filter) => filter.id) ?? [];
    expect(ids).toHaveLength(12);
    expect(ids[0]).toBe('explicit.stat_1037193709');
    expect(ids[6]).toBe('explicit.stat_3336890334');
    expect(ids.some((id) => id.endsWith('709508406'))).toBe(false);
    expect(rowsOf([stat({ tradeIds: ['item.elemental_dps'], option: 0 })]).groups).toEqual([]);
  });

  it('refuses an unported item row and a malformed property row as not-ported', () => {
    expect(errorOf([stat({ tradeIds: ['item.gem_level'] })])).toBe(
      'createTradeRequest: item.gem_level is not ported',
    );
    expect(errorOf([stat({ tradeIds: ['item.armour'], roll: null })])).toBe(
      'createTradeRequest: item.armour has no roll',
    );
    expect(errorOf([stat({ tradeIds: ['item.has_empty_modifier'], option: 3 })])).toBe(
      'createTradeRequest: no empty-modifier kind 3',
    );
    expect(errorOf([stat({ tradeIds: ['item.has_empty_modifier'], option: null })])).toBe(
      'createTradeRequest: item.has_empty_modifier has no option',
    );
    expect(errorOf([stat({ tradeIds: ['item.elemental_dps'], option: 4 })])).toBe(
      'createTradeRequest: no elemental kind 4',
    );
    expect(errorOf([stat({ tradeIds: ['item.elemental_dps'], option: null })])).toBe(
      'createTradeRequest: item.elemental_dps has no option',
    );
  });
});
