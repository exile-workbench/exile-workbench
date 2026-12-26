// @layer unit. S15c Task 5 (R19, R20, R22, R30; AC24, AC25, AC26, AC28, AC40): the Economy walk, its poll merge, the controls and the price ceiling.
import type { EconomyRow } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import {
  applyPage,
  asPrice,
  ECONOMY_SORTS,
  ceilingOf,
  ECONOMY_PAGE,
  economyRequest,
  emptyWalk,
  mergePollPage,
  pageInto,
  resetWalk,
  rowKey,
  shownRows,
  topOf,
  type EconomyControls,
} from './economy-view.ts';
import { oneOf } from '../../shell/query-state.ts';

const row = (name: string, chaos = 1, over: Partial<EconomyRow> = {}): EconomyRow => ({
  category: 'Currency',
  name,
  variant: null,
  chaos,
  last7Pct: null,
  series: [],
  thin: false,
  ...over,
});

const rows = (from: number, count: number): EconomyRow[] =>
  Array.from({ length: count }, (_, i) => row(`L${String(from + i)}`));

describe('economy controls', () => {
  it('min -3 and an unknown key read as floor 0 and every block, and a picked block writes only category at floor 0', () => {
    expect(['-3', 'abc', '', '2.5', 'Infinity'].map(asPrice)).toEqual([null, null, 0, 2.5, null]);
    expect(['name', 'last7', 'league'].map(oneOf(ECONOMY_SORTS))).toEqual(['name', 'last7', null]);
    const controls: EconomyControls = {
      category: null,
      q: '',
      sort: 'chaos',
      dir: 'desc',
      minChaos: 0,
    };
    expect(economyRequest(controls, 200)).toEqual({
      sort: 'chaos',
      dir: 'desc',
      limit: ECONOMY_PAGE,
      offset: 200,
      minChaos: 0,
    });
    expect(economyRequest({ ...controls, category: 'Runes', q: 'orb' }, 0)).toMatchObject({
      category: 'Runes',
      q: 'orb',
      offset: 0,
    });
  });
});

describe('economy walk', () => {
  it('pages of 100, 100 and 40 hold 240 rows at offset 240 done, and a repeated full page ends the walk early', () => {
    const walked = [rows(0, 100), rows(100, 100), rows(200, 40)].reduce(pageInto, emptyWalk());
    expect(walked).toMatchObject({ offset: 240, done: true, pageSize: 100, endedEarly: false });
    expect(walked.rows).toHaveLength(240);
    const first = pageInto(emptyWalk(), rows(0, 100));
    expect(first.done).toBe(false);
    const repeated = pageInto(first, rows(0, 100));
    expect(repeated).toMatchObject({ done: true, endedEarly: true, offset: 200 });
    expect(repeated.rows).toHaveLength(100);
    expect(pageInto(emptyWalk(), [])).toMatchObject({ done: true, endedEarly: false });
  });

  it('an answer of an older token changes nothing', () => {
    const walk = resetWalk(pageInto(emptyWalk(), rows(0, 3)));
    expect(walk).toMatchObject({ token: 1, rows: [], offset: 0, done: false, pageSize: 0 });
    expect(applyPage(walk, rows(0, 5), 0)).toBe(walk);
    expect(applyPage(walk, rows(0, 5), 1).rows).toHaveLength(5);
  });
});

describe('economy poll merge', () => {
  it('a new row lands before the second held key, the first held key is re-priced in place, the rest stay and offset and token are unchanged', () => {
    const held = { ...pageInto(emptyWalk(), [row('a', 1), row('b', 2), row('c', 3)]), token: 4 };
    const merged = mergePollPage(held, [row('a', 9), row('new', 5), row('b', 2)]);
    expect(merged.rows.map((r) => [r.name, r.chaos])).toEqual([
      ['a', 9],
      ['new', 5],
      ['b', 2],
      ['c', 3],
    ]);
    expect(merged).toMatchObject({ offset: 3, token: 4, done: held.done, pageSize: 3 });
    expect(mergePollPage(held, [row('head', 1)]).rows[0]?.name).toBe('head');
    expect(mergePollPage(held, [])).toBe(held);
    expect(rowKey({ category: 'Runes', name: 'a|b', variant: 'x' })).toBe('Runes|a|b|x');
  });
});

describe('economy ceiling', () => {
  it('rows at 10, 80 and a thin 9000 give the ceiling 80 rounded up and a cap of 50 hides the 80 row from the shown rows only', () => {
    const loaded = [row('ten', 10), row('eighty', 80), row('thin', 9000, { thin: true })];
    expect(ceilingOf(topOf(loaded), 1)).toBe(80);
    expect(ceilingOf(topOf([row('x', 79.31)]), 0.1)).toBe(79.4);
    expect(ceilingOf(topOf([row('only', 9000, { thin: true })]), 20)).toBe(9000);
    expect(ceilingOf(topOf([]), 1)).toBe(1);
    expect(shownRows(loaded, 50).map((r) => r.name)).toEqual(['ten']);
    expect(shownRows(loaded, null)).toBe(loaded);
    expect(loaded).toHaveLength(3);
  });
});
