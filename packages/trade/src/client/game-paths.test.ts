// @layer unit. S22 R1, AC1: the request paths per game, PoE1 under /api/trade/ with the trade2 paths' refusals, PoE2 today's paths.
import { describe, expect, it } from 'vitest';
import { pathsFor } from './game-paths.ts';
import { exchangePath, fetchPath, leaguesPath, searchPath } from './paths.ts';

const HEX = (n: number): string => n.toString(16).padStart(64, '0');
const ids = (count: number): string[] => Array.from({ length: count }, (_, i) => HEX(i + 1));

// Leagues the trade2 paths refuse: `.` and `..` (not canonical), an encoded slash or backslash.
const BAD_LEAGUES = ['.', '..', 'a/b', 'a\\b'] as const;
const LEAGUES = [
  'Mercenaries',
  'Forbidden Rites',
  'Standard?x=1#y',
  '%2f',
  ...BAD_LEAGUES,
] as const;
// Id lists the trade2 fetch path refuses: none, 11, a dot segment, a literal %2f.
const BAD_ID_LISTS = [[], ids(11), ['..'], ['a%2fb']] as const;
const ID_LISTS = [ids(1), ids(10), ...BAD_ID_LISTS] as const;

describe('paths per game', () => {
  it("poe1 answers /api/trade/search/Mercenaries, /api/trade/fetch/<10 ids>?query=<id>, /api/trade/exchange/Mercenaries and /api/leagues?type=main&realm=pc, 11 ids, .., %2f and an encoded league are refused as the trade2 paths refuse them, and poe2 answers equal today's paths for every case", () => {
    const poe1 = pathsFor('poe1');
    const poe2 = pathsFor('poe2');

    expect(poe1.search('Mercenaries')).toEqual({
      ok: true,
      value: '/api/trade/search/Mercenaries',
    });
    expect(poe1.fetch(ids(10), 'Qm4rXk7bT')).toEqual({
      ok: true,
      value: `/api/trade/fetch/${ids(10).join(',')}?query=Qm4rXk7bT`,
    });
    expect(poe1.exchange('Mercenaries')).toEqual({
      ok: true,
      value: '/api/trade/exchange/Mercenaries',
    });
    expect(poe1.leagues()).toBe('/api/leagues?type=main&realm=pc');

    // Every refusal is the trade2 path's own error for the same input.
    for (const league of BAD_LEAGUES) {
      expect(poe1.search(league).ok).toBe(false);
      expect(poe1.search(league)).toEqual(searchPath(league));
      expect(poe1.exchange(league)).toEqual(exchangePath(league));
    }
    for (const list of BAD_ID_LISTS) {
      expect(poe1.fetch(list, 'q').ok).toBe(false);
      expect(poe1.fetch(list, 'q')).toEqual(fetchPath(list, 'q'));
    }

    // PoE2 is today's functions, case for case.
    for (const league of LEAGUES) {
      expect(poe2.search(league)).toEqual(searchPath(league));
      expect(poe2.exchange(league)).toEqual(exchangePath(league));
    }
    for (const list of ID_LISTS) {
      expect(poe2.fetch(list, 'a b&c')).toEqual(fetchPath(list, 'a b&c'));
    }
    expect(poe2.leagues()).toBe(leaguesPath());
  });
});
