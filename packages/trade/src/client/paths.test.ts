// @layer unit. Request paths (S3 R1, R7): the six paths, encodeURIComponent, and the canonical-path refusal.
import { describe, expect, it } from 'vitest';
import {
  characterWindowPath,
  exchangePath,
  fetchPath,
  historyPath,
  leaguesPath,
  searchPath,
  tradeDataPath,
} from './paths.ts';
import type { Refused } from './types.ts';

const HEX = (n: number): string => n.toString(16).padStart(64, '0');
const ids = (count: number): string[] => Array.from({ length: count }, (_, i) => HEX(i + 1));

type Outcome = { readonly ok: true } | { readonly ok: false; readonly error: Refused };

// `kind/reason/retryAfterMs/field` of a refusal, the field being the detail up to its first colon.
const refusal = (result: Outcome): string =>
  result.ok
    ? 'ok'
    : [
        result.error.kind,
        result.error.reason,
        String(result.error.retryAfterMs),
        result.error.detail.split(': ')[0],
      ].join('/');

const invalid = (field: string): string => `refused/invalid-input/null/${field}`;

describe('paths', () => {
  it('builds the search, exchange, leagues and trade data paths with the league percent-encoded', () => {
    expect(searchPath('Forbidden Rites')).toEqual({
      ok: true,
      value: '/api/trade2/search/poe2/Forbidden%20Rites',
    });
    expect(exchangePath('Forbidden Rites')).toEqual({
      ok: true,
      value: '/api/trade2/exchange/Forbidden%20Rites',
    });
    expect(searchPath('Dawn of the Hunt (HC)')).toEqual({
      ok: true,
      value: '/api/trade2/search/poe2/Dawn%20of%20the%20Hunt%20(HC)',
    });
    expect(searchPath('Standard?x=1#y')).toEqual({
      ok: true,
      value: '/api/trade2/search/poe2/Standard%3Fx%3D1%23y',
    });
    expect(leaguesPath()).toBe('/api/trade2/data/leagues');
    expect(tradeDataPath('stats')).toBe('/api/trade2/data/stats');
    expect(tradeDataPath('items')).toBe('/api/trade2/data/items');
  });

  it('builds a fetch path of 1 to 10 ids joined by an unencoded comma and an encoded query id', () => {
    expect(fetchPath(ids(1), 'lZvJ2oBc5')).toEqual({
      ok: true,
      value: `/api/trade2/fetch/${HEX(1)}?query=lZvJ2oBc5`,
    });
    expect(fetchPath(ids(10), 'a b&c=d/e')).toEqual({
      ok: true,
      value: `/api/trade2/fetch/${ids(10).join(',')}?query=a%20b%26c%3Dd%2Fe`,
    });
    expect(refusal(fetchPath([], 'q'))).toEqual(invalid('ids'));
    expect(refusal(fetchPath(ids(11), 'q'))).toEqual(invalid('ids'));
  });

  it('refuses a built path that differs from its canonical form', () => {
    for (const league of ['.', '..']) {
      expect(refusal(searchPath(league))).toEqual(invalid('path'));
      expect(refusal(exchangePath(league))).toEqual(invalid('path'));
    }
    // A slash and a backslash are encoded, and an encoded slash or backslash is refused.
    expect(refusal(searchPath('a/b'))).toEqual(invalid('path'));
    expect(refusal(searchPath('a\\b'))).toEqual(invalid('path'));
    expect(refusal(fetchPath(['..'], 'q'))).toEqual(invalid('path'));
  });

  it('historyPath of Fate of the Vaal answers /api/trade2/history/Fate%20of%20the%20Vaal with no realm segment, and a league of .. or with a slash is refused not in canonical form', () => {
    expect(historyPath('Fate of the Vaal')).toEqual({
      ok: true,
      value: '/api/trade2/history/Fate%20of%20the%20Vaal',
    });
    for (const league of ['.', '..', 'a/b', 'a\\b']) {
      expect(refusal(historyPath(league))).toEqual(invalid('path'));
    }
  });
});

describe('characterWindowPath (review C1)', () => {
  it('the character and account are query values: ., .., %2e%2e, a/../b, ? and # never change the path', () => {
    const names = ['.', '..', '%2e%2e', 'a/../b', 'a?b', 'a#b'];
    const built = names.map((name) =>
      characterWindowPath({ kind: 'character-items', account: name, character: name }),
    );

    for (const path of built) {
      expect(path.ok && new URL(path.value, 'https://x.invalid').pathname).toBe(
        '/character-window/get-items',
      );
    }
    expect(built[3]).toEqual({
      ok: true,
      value: '/character-window/get-items?accountName=a%2F..%2Fb&realm=pc&character=a%2F..%2Fb',
    });
  });
});
