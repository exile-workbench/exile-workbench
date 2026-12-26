// @layer unit. Describe and the account check over the scripted trade2 market (S12a R13, R14, AC13, AC15).
import { ListingIdSchema, LeagueIdSchema, type ListingId } from '@exile-workbench/contracts';
import type { OwnAsk, ShopWatchStore } from '@exile-workbench/store';
import type { ClientError } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { describeAndCheck, pickDescribe } from './describe.ts';
import { createScriptedMarket, shopOf, type MarketScript } from './scripted-market.ts';

const ACCOUNT = 'Placeholder#0001';
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');

const askAt = (atMs: number): OwnAsk => ({
  atMs,
  amount: 1,
  currency: 'exalted',
  priceType: '~price',
  indexedAtMs: null,
  archive: { file: 'trade2-2026-10-31.jsonl', offset: 0, length: 1 },
  resultIndex: 0,
});

const parse = (ids: readonly string[]): ListingId[] => ids.map((id) => ListingIdSchema.parse(id));

const refused = {
  kind: 'refused',
  reason: 'budget',
  retryAfterMs: null,
  detail: 'background-ceiling',
} as const satisfies ClientError;

type Run = {
  readonly verdict: Awaited<ReturnType<typeof describeAndCheck>>;
  readonly market: ReturnType<typeof createScriptedMarket>;
  readonly reads: number;
};

const run = async (
  script: MarketScript,
  ids: readonly ListingId[],
  asks: ReadonlyMap<ListingId, OwnAsk> = new Map(),
): Promise<Run> => {
  const market = createScriptedMarket(script);
  let reads = 0;
  const newestAsks: ShopWatchStore['newestAsks'] = () => {
    reads += 1;
    return { ok: true, value: asks };
  };
  const verdict = await describeAndCheck(
    { trade2: market, newestAsks },
    {
      league: LEAGUE,
      account: ACCOUNT,
      ids,
      queryId: 'q1',
      parentId: 'search-1',
      boundary: [],
      signal: new AbortController().signal,
    },
  );
  return { verdict, market, reads };
};

describe('describe', () => {
  it('120 enumerated ids with 70 lacking an ask fetch 50 of those and the 10 with the oldest newest ask by at_ms then listing_id, picked from the newestAsks read, and no job_state or meta write runs', async () => {
    const shop = shopOf(120, { account: ACCOUNT });
    // Enumerated in reverse id order, so neither pick follows the enumeration by accident.
    const ids = parse(shop.map((l) => l.id).toReversed());
    const asked = ids.slice(70);
    const asks = new Map(asked.map((id, i) => [id, askAt(i < 3 ? 500 : 1000)]));
    const picks = pickDescribe(ids, asks);
    const byId = (a: string, b: string): number => (a < b ? -1 : Number(a > b));
    const oldest = [
      ...asked.slice(0, 3).toSorted(byId),
      ...asked.slice(3).toSorted(byId).slice(0, 7),
    ];
    expect(picks).toEqual([...ids.slice(0, 50), ...oldest]);

    const { verdict, market, reads } = await run({ listings: shop }, ids, asks);
    expect(reads).toBe(1);
    expect(market.fetches.flatMap((f) => f.ids)).toEqual(picks);
    expect(market.fetches.every((f) => f.ids.length <= 10 && f.queryId === 'q1')).toBe(true);
    expect(market.fetches.every((f) => f.parentId === 'search-1')).toBe(true);
    expect(verdict).toEqual({ kind: 'ok', fetches: 6, described: 60 });
  });

  it('one fetched listing of another account answers foreign with count 1, and ids whose fetches answered no listing answer empty with refused true when a chunk was refused by the bank', async () => {
    const shop = [
      ...shopOf(9, { account: ACCOUNT }),
      ...shopOf(1, { account: 'Other#0002', prefix: 'f' }),
    ];
    const foreign = await run({ listings: shop }, parse(shop.map((l) => l.id)));
    expect(foreign.verdict).toEqual({ kind: 'foreign', count: 1 });

    const unknown = parse(shopOf(15, { account: ACCOUNT, prefix: 'u' }).map((l) => l.id));
    const oneRefused = await run(
      { listings: [], fetchError: (n) => (n === 1 ? refused : null) },
      unknown,
    );
    expect(oneRefused.market.fetches).toHaveLength(2);
    expect(oneRefused.verdict).toEqual({ kind: 'empty', refused: true });

    const none = await run({ listings: [] }, unknown);
    expect(none.verdict).toEqual({ kind: 'empty', refused: false });
  });

  it('every describe fetch refused by the bank answers empty with refused true', async () => {
    const shop = shopOf(25, { account: ACCOUNT });
    const { verdict, market } = await run(
      { listings: shop, fetchError: () => refused },
      parse(shop.map((l) => l.id)),
    );
    expect(market.fetches).toHaveLength(3);
    expect(verdict).toEqual({ kind: 'empty', refused: true });
  });
});
