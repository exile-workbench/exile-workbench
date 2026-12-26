// @layer unit. S14 AC24, R21: the nav of each game in section order and SCREENS line order, a screen of another game and one with no SCREENS entry hidden.
import { describe, expect, it } from 'vitest';
import { navOf, type RegisteredScreen } from './nav.ts';

const screen = (
  id: string,
  section: RegisteredScreen['section'],
  games: RegisteredScreen['games'],
): RegisteredScreen => ({ id, section, title: id.toUpperCase(), games, noData: {}, module: 'm' });

const SCREENS = [
  screen('a', 'sell', ['poe2']),
  screen('b', 'sell', ['poe1', 'poe2']),
  screen('c', 'run', ['poe2']),
  screen('d', 'market', ['poe1']),
] as const;

const ids = (nav: ReturnType<typeof navOf>): Record<string, string[]> =>
  Object.fromEntries(nav.map((group) => [group.section, group.items.map((s) => s.id)]));

describe('navOf', () => {
  it('screens a, b, c, d under SCREENS order b, a, c, d, e give PoE2 Sell b, a and Run c, PoE1 Sell b and Market d, e in neither', () => {
    const order = ['b', 'a', 'c', 'd', 'e'];

    const poe2 = navOf(SCREENS, order, 'poe2');
    expect(poe2.map((group) => group.section)).toEqual(['sell', 'run']);
    expect(ids(poe2)).toEqual({ sell: ['b', 'a'], run: ['c'] });

    const poe1 = navOf(SCREENS, order, 'poe1');
    expect(poe1.map((group) => group.section)).toEqual(['sell', 'market']);
    expect(ids(poe1)).toEqual({ sell: ['b'], market: ['d'] });

    expect(navOf(SCREENS, ['a', 'e'], 'poe1')).toEqual([]);
    expect(navOf([], order, 'poe2')).toEqual([]);
  });
});
