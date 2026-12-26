// @layer module. S28 R3, R9, AC4, AC9: the registered shop-watch-poe1 job over the scripted market, a real store per game and the
// module's own context: its requests, its one store, its skips.
import { LeagueIdSchema, parseJson, type Game, type LeagueId } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { ClientError, Poe1TradeClient, TradeClientOf } from '@exile-workbench/trade';
import { createJob, type InProcessSpec, type TickOutcome } from '@exile-workbench/workers';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { BaseContext } from '../../define-module.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { shopWatchModule } from './index.ts';
import {
  createScriptedMarket,
  shopOf,
  type MarketScript,
  type ScriptedMarket,
} from './scripted-market.ts';

const ACCOUNT = 'Placeholder#0001';
const POE1_LEAGUE = LeagueIdSchema.parse('Mercenaries');
const POE2_LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');

const unused = (): never => {
  throw new Error('not used');
};

/** The PoE1 client of the scripted market: any call a shop tick never sends throws. */
const clientOf = (market: ScriptedMarket): Poe1TradeClient => ({
  search: unused,
  exchange: unused,
  history: unused,
  leagues: unused,
  stashTabs: unused,
  status: unused,
  sessionSaved: unused,
  ownShopSearch: market.ownShopSearch,
  fetch: market.fetch,
});

type Rig = {
  readonly market: ScriptedMarket;
  readonly poe1: TestStore;
  readonly poe2: TestStore;
  readonly logs: Readonly<Record<string, unknown>>[];
  readonly specs: InProcessSpec[];
  readonly provides: Awaited<ReturnType<typeof shopWatchModule.start>>['provides'];
  readonly tick: () => Promise<TickOutcome>;
};

const rig = async (
  opened: TestStore[],
  o: {
    readonly script?: MarketScript;
    readonly settings?: unknown;
    readonly parts?: Partial<BaseContext>;
    readonly client?: (market: ScriptedMarket) => Poe1TradeClient | undefined;
    readonly league?: LeagueId | null;
  } = {},
): Promise<Rig> => {
  const stores = {
    poe1: createTestStore({ folders: migrationFolders() }),
    poe2: createTestStore({ folders: migrationFolders() }),
  };
  opened.push(stores.poe1, stores.poe2);
  const market = createScriptedMarket(o.script ?? { listings: shopOf(5, { account: ACCOUNT }) });
  const clients: { readonly [K in Game]: TradeClientOf<K> | undefined } = {
    poe1: (o.client ?? clientOf)(market),
    poe2: undefined,
  };
  const specs: InProcessSpec[] = [];
  const logs: Readonly<Record<string, unknown>>[] = [];
  const leagues = { poe1: o.league === undefined ? POE1_LEAGUE : o.league, poe2: POE2_LEAGUE };
  const ctx = testModuleContext('shop-watch', {
    logger: pino(
      { level: 'info', base: null, timestamp: false },
      {
        write: (line: string) => {
          const parsed = parseJson(line, z.record(z.string(), z.unknown()), 'log line');
          if (parsed.ok) {
            logs.push(parsed.value);
          }
        },
      },
    ),
    store: stores.poe2.store,
    storeFor: (game) => ({ ok: true, value: stores[game].store }),
    poe2League: () => leagues.poe2,
    leagueOf: (game) => leagues[game],
    ownAccounts: () => [ACCOUNT],
    peers: { ...basePeers(), tradeFor: (game) => clients[game] },
    jobs: {
      define: (spec) => {
        if (spec.kind === 'child') {
          throw new Error('shop-watch defines no child job');
        }
        specs.push(spec);
        return {
          ...createJob(spec, {
            clock: { now: () => 0, setTimer: () => () => undefined },
            wallMs: () => 0,
            rng: () => 0.5,
          }),
          stop: async () => Promise.resolve(),
        };
      },
      state: { get: unused, put: unused },
    },
    ...o.parts,
  });
  const started = await shopWatchModule.start(ctx, o.settings ?? { poe1Enabled: true });
  // Every store commit lands on the writer's next fake monotonic turn: turn the PoE1 clock until the tick ends.
  const tick = async (): Promise<TickOutcome> => {
    const spec = specs.find((s) => s.name === 'shop-watch-poe1');
    if (spec === undefined) {
      throw new Error('no shop-watch-poe1 job');
    }
    const state = { done: false };
    const pending = spec.tick(new AbortController().signal).finally(() => {
      state.done = true;
    });
    for (let turn = 0; turn < 400 && !state.done; turn += 1) {
      await stores.poe1.mono.advanceAsync(0);
    }
    return pending;
  };
  return { market, ...stores, logs, specs, provides: started.provides, tick };
};

const polls = (test: TestStore, league: LeagueId): number => {
  const read = test.store.shopWatch.newestPolls(league, ACCOUNT, 10);
  return read.ok ? read.value.length : -1;
};

const REFUSED = {
  kind: 'refused',
  reason: 'budget',
  retryAfterMs: null,
  detail: 'background-ceiling',
} as const satisfies ClientError;

describe('shop-watch-poe1', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('with poe1Enabled, a PoE1 league and an own account one tick writes one poll to state-poe1.db and none to state-poe2.db, every request of the walk, the sweep and the describe carries origin shop-watch-poe1, and a fetched listing of another account ends the tick failed with nothing written', async () => {
    // Search 5 (the second tick's second page) is refused: the walk stops short and the sweep resolves the rest by id.
    const r = await rig(opened, {
      script: {
        listings: shopOf(150, { account: ACCOUNT }),
        searchError: (n) => (n === 5 ? REFUSED : null),
      },
    });
    expect(r.specs.find((s) => s.name === 'shop-watch-poe1')?.enabled()).toBe(true);
    expect(await r.tick()).toBe('changed');
    expect([polls(r.poe1, POE1_LEAGUE), polls(r.poe1, POE2_LEAGUE)]).toEqual([1, 0]);
    expect([polls(r.poe2, POE1_LEAGUE), polls(r.poe2, POE2_LEAGUE)]).toEqual([0, 0]);
    const walked = r.market.searches.length;
    expect(walked).toBe(3);

    await r.tick();
    const swept = r.poe1.store.shopWatch.newestPolls(POE1_LEAGUE, ACCOUNT, 1);
    expect(swept.ok && swept.value[0]?.resolved).toBeGreaterThan(0);
    const calls = [...r.market.searches, ...r.market.fetches];
    expect(new Set(calls.map((c) => [c.origin, c.priority, c.league].join(' ')))).toEqual(
      new Set(['shop-watch-poe1 background Mercenaries']),
    );
    const peer = r.provides?.shopWatchFor?.('poe1');
    expect(peer?.lastBaseline(POE1_LEAGUE)?.seen).toBe(150);
    expect(peer?.account()).toBe(ACCOUNT);
    expect(r.provides?.shopWatchFor?.('poe2')).toBe(r.provides?.shopWatch);
    expect(r.provides?.shopWatch?.lastBaseline(POE1_LEAGUE)).toBeNull();

    // A listing of another account in the account's own search is a broken answer.
    const broken = await rig(opened, {
      client: (market) => ({
        ...clientOf(market),
        fetch: async (input) => {
          const answer = await market.fetch(input);
          return answer.ok
            ? {
                ...answer,
                value: {
                  ...answer.value,
                  listings: answer.value.listings.map((l) => ({
                    ...l,
                    listing: { ...l.listing, account: { name: 'Other#0002' } },
                  })),
                },
              }
            : answer;
        },
      }),
    });
    expect(await broken.tick()).toBe('failed');
    expect([polls(broken.poe1, POE1_LEAGUE), polls(broken.poe2, POE1_LEAGUE)]).toEqual([0, 0]);
    const rows = broken.poe1.store.shopWatch.listings(POE1_LEAGUE, ACCOUNT, { gone: true });
    expect(rows.ok && rows.value).toEqual([]);
    expect(broken.logs).toContainEqual(
      expect.objectContaining({ event: 'shop-watch.foreign', game: 'poe1', count: 5 }),
    );
  });

  it('no PoE1 league, no own account and no PoE1 client each send nothing and answer unchanged with one skipped line per change of reason', async () => {
    const cases = [
      { over: { league: null }, reason: 'no-league' },
      { over: { parts: { ownAccounts: () => [] } }, reason: 'no-account' },
    ] as const;
    for (const c of cases) {
      const r = await rig(opened, c.over);
      expect([await r.tick(), await r.tick()]).toEqual(['unchanged', 'unchanged']);
      expect(r.market.searches.length + r.market.fetches.length).toBe(0);
      expect(r.logs).toEqual([
        expect.objectContaining({ event: 'shop-watch.skipped', reason: c.reason, game: 'poe1' }),
      ]);
    }
    // R9 "as S12a answers for the same cause": with no client the shared tick yields, with no line (D-S28X-4).
    const clientless = await rig(opened, { client: () => undefined });
    expect([await clientless.tick(), await clientless.tick()]).toEqual(['yielded', 'yielded']);
    expect(clientless.market.searches.length + clientless.market.fetches.length).toBe(0);

    // R9: with the PoE1 store down no PoE1 job is defined, and its peer is absent.
    const storeless = await rig(opened, {
      parts: {
        storeFor: (game) => ({ ok: false, error: { code: 'store.unavailable', game } }),
      },
    });
    expect(storeless.specs.map((s) => s.name)).toEqual(['shop-watch-poe2']);
    expect(storeless.provides?.shopWatchFor?.('poe1')).toBeUndefined();
    const fresh = await rig(opened, { settings: {} });
    expect(fresh.specs.map((s) => [s.name, s.game, s.enabled()])).toEqual([
      ['shop-watch-poe2', 'poe2', false],
      ['shop-watch-poe1', 'poe1', false],
    ]);
  });
});
