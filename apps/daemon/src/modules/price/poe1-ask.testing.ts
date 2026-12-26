// The PoE1 paid ask's test parts: a ladder input, a priced run, a stored-pass market, a paid ask over a memory
// store, game data building one input, and POST /price served on inject.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJson,
  PriceRunSchema,
  type Game,
  type Trade2SearchBody,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import type { PricingInput, runPricing } from '@exile-workbench/pricing';
import type { TradeClientOf } from '@exile-workbench/trade';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import type { BaseContext } from '../../define-module.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { LIFE_LINE, ladderInput } from '../../ladder-ask.testing.ts';
import { basePeers, storeWith, testModuleContext } from '../../module-context.testing.ts';
import { poe1PassOf } from '../../poe1-pass.testing.ts';
import { createServer } from '../../http/server.ts';
import { createPaidAsk } from './ask.ts';
import { countingTrade2, health, type memoryStore } from './ask-testing.ts';
import { registerPriceRoute, type PriceRouteDeps } from './route.ts';

export const WORLD = {
  league: LeagueIdSchema.parse('Mercenaries'),
  now: 1_800_000_000_000,
} as const;

/** A PoE1 ladder input as game-data hands it (the run is faked, nothing reads its members). */
export const inputOf = (): PricingInput => ({
  ...ladderInput({ game: 'poe1', league: WORLD.league, stats: [] }),
  aptFilters: {},
});

/** A priced PoE1 run as the pricing run answers it: the recorded ring run moved to the PoE1 league. */
export const pricedRun = (): Awaited<ReturnType<typeof runPricing>> => {
  const run = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!run.ok) {
    throw new Error('the ring run does not parse');
  }
  return { ok: true, value: { ...run.value, game: 'poe1', league: WORLD.league, warnings: [] } };
};

type Poe1Market = NonNullable<Parameters<typeof createPaidAsk>[0]['poe1']>['market'];

/** The stored-pass market a PoE1 run reads: a pass with no rates (the fake run reads nothing of it). */
export const marketOf = (): Poe1Market => () => ({
  ok: true,
  value: {
    view: {
      kind: 'missing',
      league: WORLD.league,
      reason: 'disabled',
      fill: 'idle',
      fillWaitMs: null,
      storeReason: null,
    },
    rates: null,
    warnings: [],
    priceExchange: () => ({
      ok: false,
      error: { reason: 'no-exchange-prices', types: [], downloading: false, text: 'unused' },
    }),
  },
});

/** A paid ask over `store` whose every run answers `ran` (default `pricedRun`), at once or when its promise settles. */
export const rulesRig = (
  store: ReturnType<typeof memoryStore>,
  ran: () => ReturnType<typeof runPricing> | Awaited<ReturnType<typeof runPricing>> = pricedRun,
) => {
  const runs = { n: 0 };
  const paid = createPaidAsk({
    recordAsk: store.pricing.recordAsk,
    cachedAnswer: store.pricing.cachedAnswer,
    nowMs: () => WORLD.now,
    health: health({ writable: true, nowMs: WORLD.now }),
    tierTable: () => null,
    pseudoTables: () => null,
    ninja: undefined,
    trade2: countingTrade2().client,
    bankStatus: () => null,
    ownAccounts: () => [],
    clock: { sleep: async () => Promise.resolve(), runId: () => 'b'.repeat(32) },
    signal: new AbortController().signal,
    runPricing: async () => {
      runs.n += 1;
      return Promise.resolve(ran());
    },
    info: () => undefined,
    poe1: {
      market: marketOf(),
      tierTable: () => null,
      request: () => ({ ok: false, error: { kind: 'not-ported', error: 'unused' } }),
    },
  });
  return { paid, runs };
};

/** Game data whose buildInput is `buildInput`; its other members answer nothing a route test reads. */
export const gameDataBuilding = (buildInput: GameData['buildInput']): GameData => ({
  buildInput,
  buildListingInput: () => ({ ok: false, error: { reason: 'not-ported', error: 'unused' } }),
  tradeTagToRefName: () => new Map(),
  tierTable: () => null,
  pseudoTables: () => null,
});

/** POST /price on inject: `serve` registers the route on a new server, `closeAll` closes every one served. */
export const priceRouteServer = (o: { readonly port: number; readonly token: string }) => {
  const apps: FastifyInstance[] = [];
  const serve = async (deps: PriceRouteDeps): Promise<FastifyInstance> => {
    const app = createServer({ port: o.port, token: o.token, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerPriceRoute(app, deps);
    await app.ready();
    return app;
  };
  const post = async (app: FastifyInstance, body: unknown) =>
    app.inject({
      method: 'POST',
      url: '/price',
      headers: {
        host: `127.0.0.1:${String(o.port)}`,
        'content-type': 'application/json',
        'x-apt-token': o.token,
      },
      payload: JSON.stringify(body),
    });
  const closeAll = async (): Promise<void> => {
    for (const app of apps.splice(0)) {
      await app.close();
    }
  };
  return { serve, post, closeAll };
};

const unused = (): never => {
  throw new Error('not used');
};

const RING_BODY = {
  query: { status: { option: 'securable' }, stats: [{ type: 'and', filters: [] }] },
  sort: { price: 'asc' },
} as const satisfies Trade2SearchBody;

/** PoE1 game data: every text builds a ring with one sendable life line under one rung-0 hash, its APT builder one fixed body. */
export const lifeRingData = (): GameData => ({
  buildInput: () => ({
    ok: true,
    value: {
      ...{ kind: 'input', rung0Hash: 'r1', warnings: [] },
      input: {
        ...ladderInput({ game: 'poe1', league: WORLD.league, stats: [LIFE_LINE] }),
        aptFilters: {},
      },
    },
  }),
  buildListingInput: unused,
  tradeTagToRefName: () => new Map(),
  tierTable: () => null,
  pseudoTables: () => null,
  poe1: {
    tierTable: () => null,
    request: () => ({ ok: true, value: { body: RING_BODY, text: JSON.stringify(RING_BODY) } }),
  },
});

/** The price module's context over one PoE1 client, the life ring, the checks of `store` and a stored PoE1 pass; `parts` replace any member. */
export const poe1Context = (
  client: TradeClientOf<'poe1'>,
  store: ReturnType<typeof memoryStore>,
  parts: Partial<BaseContext>,
): BaseContext => {
  const pass = () => poe1PassOf(WORLD.league, WORLD.now - 60_000);
  const clients: { readonly [G in Game]: TradeClientOf<G> | undefined } = {
    poe1: client,
    poe2: undefined,
  };
  return testModuleContext('price', {
    ...testHubParts('price'),
    status: { fail: () => undefined, off: () => undefined },
    leagueOf: (game) => (game === 'poe1' ? WORLD.league : null),
    gameDataOf: () => ({ ok: true, value: lifeRingData() }),
    storeFor: () => ({
      ok: true,
      value: {
        ...storeWith({
          ...{ append: unused, appendAnswer: unused, appendLine: unused },
          ...{ writable: unused, read: unused },
        }),
        pricing: { ...store.pricing, checksByIds: unused, recordMarketWatchRun: unused },
        health: health({ writable: true, nowMs: WORLD.now }),
      },
    }),
    peers: {
      ...basePeers(),
      tradeFor: (game) => clients[game],
      ninjaPoe1: { latest: pass, priors: () => [], asked: pass, passAgeMs: () => null },
    },
    ...parts,
  });
};
