// @layer module. S30 R4, AC5: a PoE1 cold start over an injected listing input (no game data loaded) ranks by PoE1's learned view, read through liquidityFor at each run.
import { itemHash, LeagueIdSchema, ListingIdSchema, type Game } from '@exile-workbench/contracts';
import { buildQuery, type LiquidityView, type runPricing } from '@exile-workbench/pricing';
import type { OwnListing } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { Peers } from '../../define-module.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { poe1LiquidityOf } from '../../poe1-liquidity.ts';
import { poe1PassOf } from '../../poe1-pass.testing.ts';
import { poe1MarketOf } from '../../poe1-run-parts.ts';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { coldStart, type ColdStartDeps } from './cold-start.ts';
import { marketJobOf, poe1SideOf } from './index.ts';
import { LEAGUES, marketRig, mine, notPorted, poe1Input, poe1Page } from './market-rig.testing.ts';
import { drive } from './market-watch-fakes.ts';
import { marketWatchPorts } from './store-adapter.ts';

const NOW = 1_800_000_000_000;
const LEAGUE = LeagueIdSchema.parse('Mercenaries');
const MINE = ListingIdSchema.parse('mine0001');

const unused = (): never => {
  throw new Error('not used');
};

const LISTING: OwnListing = {
  league: LEAGUE,
  listingId: MINE,
  account: 'Owner#0001',
  firstSeenMs: NOW - 3_600_000,
  lastSeenMs: NOW,
  goneAtMs: null,
  goneKind: null,
  ask: {
    atMs: NOW,
    amount: 9,
    currency: 'chaos',
    priceType: '~price',
    indexedAtMs: NOW,
    archive: { file: 'trade2-fetch/0001.jsonl', offset: 0, length: 1 },
    resultIndex: 0,
  },
} as const;

describe('market-watch-poe1 liquidity', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('a cold start over an injected PoE1 listing input reads the PoE1 view through liquidityFor poe1, a spy recording the game, and an absent peer reads an empty view', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const view: LiquidityView = new Map([['explicit.stat_chaos', { ewma: 9, samples: 50 }]]);
    const asked: unknown[] = [];
    const peer = { learnSoon: unused, status: unused } as const;
    const liquidityFor: NonNullable<Peers['liquidityFor']> = (game: Game) => ({
      ...peer,
      view: (league: string, category: string | null) => {
        asked.push([game, league, category]);
        return { view };
      },
    });
    // The peers object the module holds: liquidityFor appears on it after the function was made.
    const peers: { liquidityFor?: NonNullable<Peers['liquidityFor']> } = {};
    const contexts: Parameters<typeof runPricing>[1][] = [];
    const stopped: typeof runPricing = async (_input, ctx) => {
      contexts.push(ctx);
      return Promise.resolve({
        ok: false,
        error: {
          kind: 'stopping',
          error: 'stopped',
          retryAfterMs: null,
          spend: { searches: 0, fetches: 0 },
          steps: [],
        },
      });
    };
    const module = testModuleContext('market-watch', {
      peers: {
        ...basePeers(),
        ninjaPoe1: {
          latest: () => poe1PassOf(LEAGUE, NOW - 60_000),
          priors: () => [],
          asked: () => poe1PassOf(LEAGUE, NOW - 60_000),
          passAgeMs: () => null,
        },
      },
    });
    const deps: ColdStartDeps = {
      origin: 'market-watch-poe1',
      poe1: {
        market: poe1MarketOf(module),
        tierTable: () => null,
        request: () => ({ ok: false, error: { kind: 'not-ported', error: 'unused' } }),
      },
      ports: marketWatchPorts({
        shopWatch: { account: () => 'Owner#0001', listings: () => ({ ok: true, value: [] }) },
        marketWatch: store.marketWatch,
        pricing: store.pricing,
        archive: {
          read: async () =>
            Promise.resolve({
              ok: true,
              value: JSON.stringify({
                v: 1,
                kind: 'fetch',
                body: JSON.stringify({ result: [{ id: MINE, listing: {}, item: {} }] }),
              }),
            }),
        },
        buildListingInput: () => ({
          ok: true,
          value: { kind: 'input', input: poe1Input(), rung0Hash: itemHash('r1'), warnings: [] },
        }),
        salesWatch: () => undefined,
      }),
      trade: {
        search: unused,
        fetch: unused,
        delay: async () => Promise.resolve(),
        gateMs: () => 1000,
        signal: new AbortController().signal,
      },
      league: LEAGUE,
      tradeOptions: { collapse: 'app', currency: null, listed: null },
      tierTable: () => null,
      pseudoTables: () => null,
      ownAccounts: () => [],
      nowMs: () => NOW,
      runId: () => 'c'.repeat(32),
      underLowSinceMs: null,
      storeWritable: () => true,
      logger: { warn: () => undefined },
      runPricing: stopped,
      liquidity: poe1LiquidityOf(peers),
    };

    await drive(mono, coldStart(LISTING, deps));
    peers.liquidityFor = liquidityFor;
    await drive(mono, coldStart(LISTING, deps));

    expect(contexts.map((c) => [c.liquidity, c.liquidityError])).toEqual([
      [new Map(), undefined],
      [view, undefined],
    ]);
    expect(asked).toEqual([['poe1', LEAGUE, 'Ring']]);
    await drive(mono, store.close());
  });

  it("the registered PoE1 side's cold start, its listing input injected (D10), reads PoE1's learned view through liquidityFor", async () => {
    const asked: unknown[] = [];
    const line = JSON.stringify({
      v: 1,
      kind: 'fetch',
      body: JSON.stringify({ result: [{ id: mine(), listing: {}, item: { typeLine: 'Ring' } }] }),
    });
    const r = await marketRig(opened, {
      settings: {},
      page: poe1Page(100, 5),
      lines: { poe1: line, poe2: line },
      parts: {
        gameDataOf: () => ({
          ok: true,
          value: { ...notPorted, poe1: { tierTable: () => null, request: buildQuery } },
        }),
      },
      peers: {
        liquidityFor: (game) => ({
          learnSoon: () => undefined,
          status: () => ({ backlog: 0, unreadable: 0, stuck: null, error: null }),
          view: (league, category) => {
            asked.push([game, league, category]);
            return { view: new Map() };
          },
        }),
      },
    });
    const side = poe1SideOf(r.ctx, () => true);
    if (side === undefined) {
      throw new Error('the PoE1 store is open');
    }
    marketJobOf(r.ctx, {
      ...side,
      buildListingInput: () => ({
        ok: true,
        value: { kind: 'input', input: poe1Input(), rung0Hash: 'r0', warnings: [] },
      }),
    });
    const spec = r.specs.at(-1);
    expect(spec && (await drive(r.stores.poe1.mono, spec.tick(new AbortController().signal)))).toBe(
      'changed',
    );
    expect(r.written).toEqual([{ game: 'poe1', kind: 'run', origin: 'market-watch-poe1' }]);
    expect(asked).toEqual([['poe1', LEAGUES.poe1, 'Ring']]);
  });
});
