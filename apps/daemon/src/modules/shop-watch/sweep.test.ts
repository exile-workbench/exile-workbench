// @layer unit. The sweep over the scripted trade2 market (S12a R16, R33, AC7, AC17, AC34): chunks, spacing, refusals.
import { LeagueIdSchema, ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import type { ClientError } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { createScriptedMarket, shopOf, type MarketScript } from './scripted-market.ts';
import { needsSweep, sweepShop } from './sweep.ts';
import { STOPS, walkShop } from './walk.ts';

const ACCOUNT = 'Placeholder#0001';
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');

const refused = {
  kind: 'refused',
  reason: 'budget',
  retryAfterMs: null,
  detail: 'background-ceiling',
} as const satisfies ClientError;

const parse = (ids: readonly string[]): ListingId[] => ids.map((id) => ListingIdSchema.parse(id));

type Sleep = (ms: number, signal: AbortSignal, controller: AbortController) => Promise<void>;

const sweepOver = async (
  script: MarketScript,
  candidates: readonly ListingId[],
  sleep?: Sleep,
): Promise<{
  readonly result: Awaited<ReturnType<typeof sweepShop>>;
  readonly market: ReturnType<typeof createScriptedMarket>;
  readonly waits: number[];
}> => {
  const market = createScriptedMarket(script);
  const waits: number[] = [];
  const controller = new AbortController();
  const result = await sweepShop(
    {
      trade2: market,
      sleep: async (ms, signal) => {
        waits.push(ms);
        return sleep === undefined ? Promise.resolve() : sleep(ms, signal, controller);
      },
    },
    { league: LEAGUE, queryId: 'q1', parentId: 'search-1', candidates, signal: controller.signal },
  );
  return { result, market, waits };
};

describe('sweep', () => {
  it('total 366 with 288 enumerated and 78 unsold rows not enumerated sends 8 chunks of at most 10 ids 6000 fake ms apart and resolves 78, and chunk 3 refused resolves 68', async () => {
    const shop = shopOf(366, { account: ACCOUNT });
    const candidates = parse(shop.slice(288).map((l) => l.id));
    expect(needsSweep(366, 288)).toBe(true);
    const all = await sweepOver({ listings: shop }, candidates);
    expect(all.market.fetches.map((f) => f.ids.length)).toEqual([10, 10, 10, 10, 10, 10, 10, 8]);
    expect(all.waits).toEqual(Array.from({ length: 7 }, () => 6000));
    expect(all.result.resolved).toEqual(candidates);
    expect(all.result).toMatchObject({ fetches: 8, refused: false });

    const third = await sweepOver(
      { listings: shop, fetchError: (n) => (n === 3 ? refused : null) },
      candidates,
    );
    expect(third.result.resolved).toHaveLength(68);
    expect(third.result).toMatchObject({ fetches: 7, refused: true });
  });

  it('after a walk stopped on a page with no new ids the sweep probes the unenumerated unsold rows under the first page query id', async () => {
    const same = shopOf(262, { account: ACCOUNT, amount: 5, prefix: 'a' });
    const rest = shopOf(104, { account: ACCOUNT, prefix: 'b' }).map((l, i) => ({
      ...l,
      amount: 6 + i,
    }));
    const script = { listings: [...same, ...rest] };
    const market = createScriptedMarket(script);
    const walk = await walkShop(
      { trade2: market, sleep: async () => Promise.resolve() },
      { league: LEAGUE, account: ACCOUNT, signal: new AbortController().signal },
    );
    if (walk.kind !== 'walked') {
      throw new Error('the walk was refused');
    }
    expect(walk.stopped).toBe(STOPS.noNewIds);
    expect(needsSweep(walk.total, walk.ids.length)).toBe(true);
    const seen = new Set<string>(walk.ids);
    const candidates = parse(script.listings.map((l) => l.id).filter((id) => !seen.has(id)));
    const swept = createScriptedMarket(script);
    const result = await sweepShop(
      { trade2: swept, sleep: async () => Promise.resolve() },
      {
        league: LEAGUE,
        queryId: walk.firstQueryId ?? '',
        parentId: walk.firstRecordId,
        candidates,
        signal: new AbortController().signal,
      },
    );
    expect(swept.fetches.every((f) => f.queryId === 'q1' && f.parentId === 'search-1')).toBe(true);
    expect(walk.ids.length + result.resolved.length).toBe(366);
  });

  it('an abort during the spacing ends the sweep within one fake step with no further fetch', async () => {
    const shop = shopOf(40, { account: ACCOUNT });
    const { result, market, waits } = await sweepOver(
      { listings: shop },
      parse(shop.map((l) => l.id)),
      async (_ms, signal, controller) => {
        controller.abort();
        return Promise.reject(
          signal.reason instanceof Error ? signal.reason : new Error('aborted'),
        );
      },
    );
    expect(waits).toEqual([6000]);
    expect(market.fetches).toHaveLength(1);
    expect(result.resolved).toHaveLength(10);
  });

  it('a known total met by the walk or a null total sends no chunk, and 600 candidates send at most 50 chunks', async () => {
    expect(needsSweep(366, 366)).toBe(false);
    expect(needsSweep(null, 10)).toBe(false);
    const shop = shopOf(600, { account: ACCOUNT });
    const { market, result } = await sweepOver({ listings: shop }, parse(shop.map((l) => l.id)));
    expect(market.fetches).toHaveLength(50);
    expect(result.resolved).toHaveLength(500);
  });
});
