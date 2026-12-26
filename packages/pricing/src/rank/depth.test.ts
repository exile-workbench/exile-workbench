// @layer unit. S4 R9: tier depth over the injected PoE2 tier table, a short or unreadable row costs depth.
import { describe, expect, it } from 'vitest';
import type { Poe2TierTable, StatFilter } from '../types.ts';
import { depthOf } from './depth.ts';

type Entry = { readonly keys: readonly string[]; readonly weights: readonly number[] };

const statOf = (tradeId: string): StatFilter => ({
  tradeIds: [tradeId],
  text: '+# to maximum Life',
  statRef: '+# to maximum Life',
  tag: 'explicit',
  roll: null,
  option: null,
  sourceTiers: [1],
  hidden: false,
  disabled: false,
});

const tableOf = (entries: readonly Entry[]): Poe2TierTable => ({
  entries: new Map([['3299347043', entries]]),
  baseTags: new Map([
    ['Leather Belt', ['belt', 'default']],
    ['Iron Ring', ['ring']],
  ]),
});

describe('depthOf', () => {
  it('counts the entries whose first key the base carries has a positive weight, null when none', () => {
    const table = tableOf([
      { keys: ['belt', 'default'], weights: [1, 0] },
      { keys: ['ring', 'belt'], weights: [0, 1] },
      { keys: ['amulet', 'default'], weights: [1, 0] },
      { keys: ['default'], weights: [1] },
    ]);

    expect([
      depthOf(statOf('explicit.stat_3299347043'), 'Leather Belt', table),
      depthOf(statOf('fractured.stat_3299347043'), 'Iron Ring', table),
      depthOf(statOf('explicit.stat_3299347043'), 'Unknown Base', table),
      depthOf(statOf('explicit.stat_3299347043'), null, table),
      depthOf(statOf('explicit.stat_1'), 'Leather Belt', table),
    ]).toEqual([3, 1, 1, 1, null]);
  });

  it('answers null when no entry rolls on the base', () => {
    const table = tableOf([{ keys: ['ring', 'default'], weights: [1, 0] }]);

    expect(depthOf(statOf('explicit.stat_3299347043'), 'Leather Belt', table)).toBeNull();
  });

  it('a short or unreadable row costs depth and never throws', () => {
    // The table arrives from a file: Reflect writes the shapes its type rules out.
    const keysNotAList = { keys: ['belt'], weights: [1] };
    Reflect.set(keysNotAList, 'keys', 'belt');
    const weightsNull = { keys: ['belt'], weights: [1] };
    Reflect.set(weightsNull, 'weights', null);
    const rows: Entry[] = [
      { keys: ['belt'], weights: [] },
      { keys: ['belt'], weights: [Number.NaN] },
      keysNotAList,
      weightsNull,
      { keys: ['belt', 'default'], weights: [1, 1] },
    ];
    Reflect.set(rows, rows.length, null);
    const notAList = tableOf([]);
    Reflect.set(notAList, 'entries', new Map([['3299347043', 'not a list']]));
    const noTags = tableOf([{ keys: ['belt'], weights: [1] }]);
    Reflect.set(noTags, 'baseTags', new Map([['Leather Belt', 'belt']]));

    expect([
      depthOf(statOf('explicit.stat_3299347043'), 'Leather Belt', tableOf(rows)),
      depthOf(statOf('explicit.stat_3299347043'), 'Leather Belt', notAList),
      depthOf(statOf('explicit.stat_3299347043'), 'Leather Belt', noTags),
    ]).toEqual([1, null, null]);
  });
});
