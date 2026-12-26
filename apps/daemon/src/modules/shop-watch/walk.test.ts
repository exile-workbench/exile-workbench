// @layer unit. The shop walk over the scripted trade2 market (S12a R9-R12, R33): pages, cursors, the tail, refusals, stops.
import type { ClientError } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import {
  createScriptedMarket,
  shopOf,
  type MarketListing,
  type MarketScript,
} from './scripted-market.ts';
import { STOPS, walkShop, type WalkResult } from './walk.ts';

const ACCOUNT = 'Placeholder#0001';
const LEAGUE = 'Rise of the Abyssal';

type Run = {
  readonly result: WalkResult;
  readonly market: ReturnType<typeof createScriptedMarket>;
  readonly waits: number[];
};

const walkOver = async (
  script: Omit<MarketScript, 'listings'> & { readonly listings: readonly MarketListing[] },
  sleep?: (ms: number, signal: AbortSignal, controller: AbortController) => Promise<void>,
): Promise<Run> => {
  const market = createScriptedMarket(script);
  const waits: number[] = [];
  const controller = new AbortController();
  const result = await walkShop(
    {
      trade2: market,
      sleep: async (ms, signal) => {
        waits.push(ms);
        return sleep === undefined ? Promise.resolve() : sleep(ms, signal, controller);
      },
    },
    { league: LEAGUE, account: ACCOUNT, signal: controller.signal },
  );
  return { result, market, waits };
};

const walked = (run: Run): Extract<WalkResult, { kind: 'walked' }> => {
  if (run.result.kind !== 'walked') {
    throw new Error('the walk was refused');
  }
  return run.result;
};

const budget = (retryAfterMs: number | null): ClientError => ({
  kind: 'refused',
  reason: 'budget',
  retryAfterMs,
  detail: 'background-ceiling',
});

const pageKinds = (run: Run): string[] => run.market.searches.map((s) => s.page.kind);

describe('shop walk', () => {
  it('250 own listings at distinct prices send 3 first or after pages and 1 tail page, each after cursor the boundary listing own currency and amount, and enumerate 250 ids', async () => {
    const run = await walkOver({ listings: shopOf(250, { account: ACCOUNT }) });
    const result = walked(run);
    expect(pageKinds(run)).toEqual(['first', 'after', 'after', 'tail']);
    expect(run.market.searches.map((s) => s.page)).toEqual([
      { kind: 'first' },
      { kind: 'after', currency: 'exalted', amount: 100 },
      { kind: 'after', currency: 'exalted', amount: 199 },
      { kind: 'tail' },
    ]);
    expect(new Set(result.ids).size).toBe(250);
    expect(result).toMatchObject({ total: 250, searches: 4, pages: 3, stopped: null, fetches: 2 });
    expect(
      run.market.searches.every(
        (s) => s.priority === 'background' && s.origin === 'shop-watch-poe2',
      ),
    ).toBe(true);
  });

  it('262 listings at one price among 366 stop on the second page with a page returned no new ids and send no tail', async () => {
    const same = shopOf(262, { account: ACCOUNT, amount: 5, prefix: 'a' });
    const rest = shopOf(104, { account: ACCOUNT, prefix: 'b' }).map((l, i) => ({
      ...l,
      amount: 6 + i,
    }));
    const run = await walkOver({ listings: [...same, ...rest] });
    expect(pageKinds(run)).toEqual(['first', 'after']);
    expect(walked(run)).toMatchObject({ total: 366, stopped: STOPS.noNewIds, searches: 2 });
    expect(walked(run).ids).toHaveLength(100);
  });

  it('700 listings send 6 pages, stop with the page cap was reached and send no tail', async () => {
    const run = await walkOver({ listings: shopOf(700, { account: ACCOUNT }) });
    expect(pageKinds(run)).toEqual(['first', 'after', 'after', 'after', 'after', 'after']);
    expect(walked(run)).toMatchObject({ pages: 6, stopped: STOPS.pageCap, searches: 6 });
  });

  it('a boundary fetch answering null for the last two ids takes the cursor from the third last, and no priced boundary listing stops with the boundary page could not be priced', async () => {
    const nulls = await walkOver({
      listings: shopOf(150, { account: ACCOUNT }),
      nullIds: new Set(['p0099', 'p0100']),
    });
    expect(nulls.market.searches[1]?.page).toEqual({
      kind: 'after',
      currency: 'exalted',
      amount: 98,
    });

    const priced = shopOf(40, { account: ACCOUNT });
    const unpriced = shopOf(110, { account: ACCOUNT, prefix: 'u' }).map((l) => ({
      ...l,
      amount: null,
    }));
    const run = await walkOver({ listings: [...priced, ...unpriced] });
    expect(pageKinds(run)).toEqual(['first']);
    expect(walked(run)).toMatchObject({ stopped: STOPS.unpriced, searches: 1, fetches: 1 });
  });

  it('page 2 refused with retryAfterMs 12000 waits 12000 fake ms and resends, 90000 waits 30000, and refused twice stops with the budget refused a page', async () => {
    const listings = shopOf(150, { account: ACCOUNT });
    const once = await walkOver({
      listings,
      searchError: (n) => (n === 2 ? budget(12_000) : null),
    });
    expect(once.waits).toEqual([12_000]);
    expect(pageKinds(once)).toEqual(['first', 'after', 'after', 'tail']);
    expect(walked(once)).toMatchObject({ stopped: null, searches: 3 });
    expect(new Set(walked(once).ids).size).toBe(150);

    const long = await walkOver({
      listings,
      searchError: (n) => (n === 2 ? budget(90_000) : null),
    });
    expect(long.waits).toEqual([30_000]);

    const twice = await walkOver({
      listings,
      searchError: (n) => (n === 2 || n === 3 ? budget(12_000) : null),
    });
    expect(twice.waits).toEqual([12_000]);
    expect(pageKinds(twice)).toEqual(['first', 'after', 'after']);
    expect(walked(twice)).toMatchObject({ stopped: STOPS.budget, searches: 1 });
  });

  it('every boundary fetch names its page query id and the search record as parentId', async () => {
    const run = await walkOver({ listings: shopOf(250, { account: ACCOUNT }) });
    expect(run.market.fetches.map((f) => [f.queryId, f.parentId, f.ids.length])).toEqual([
      ['q1', 'search-1', 10],
      ['q2', 'search-2', 10],
    ]);
    expect(run.market.fetches[0]?.ids.at(-1)).toBe('p0100');
  });

  it('page 2 answered TradeError rate-limited stops with the trade site rate-limited a page, not the budget refused a page, and sends no wait or retry', async () => {
    const run = await walkOver({
      listings: shopOf(150, { account: ACCOUNT }),
      searchError: (n) =>
        n === 2
          ? {
              kind: 'trade-error',
              status: 429,
              code: 3,
              message: 'Rate limit exceeded',
              class: 'rate-limited',
            }
          : null,
    });
    expect(run.waits).toEqual([]);
    expect(pageKinds(run)).toEqual(['first', 'after']);
    expect(walked(run)).toMatchObject({ stopped: STOPS.rateLimited, searches: 2 });
  });

  it('an abort during the refusal wait ends the walk within one fake step with no further send', async () => {
    const run = await walkOver(
      {
        listings: shopOf(150, { account: ACCOUNT }),
        searchError: (n) => (n === 2 ? budget(12_000) : null),
      },
      async (_ms, signal, controller) => {
        controller.abort();
        return Promise.reject(
          signal.reason instanceof Error ? signal.reason : new Error('aborted'),
        );
      },
    );
    expect(run.waits).toEqual([12_000]);
    expect(pageKinds(run)).toEqual(['first', 'after']);
    expect(run.market.fetches).toHaveLength(1);
    expect(walked(run)).toMatchObject({ stopped: STOPS.aborted });
  });
});
