// Test kit of doors-peer.module.test.ts: the agent module over the daemon's real server, real trade clients on a fake GGG,
// in-memory agent_searches and a hand-driven clock. Test code only: nothing in the module imports it.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJson,
  parseJsonText,
  PriceRunSchema,
  toPriceAnswer,
  type Game,
  type LeagueId,
} from '@exile-workbench/contracts';
import type { GameData, Rung0Outcome } from '@exile-workbench/game-data';
import { buildQuery, type PricingInput } from '@exile-workbench/pricing';
import type { AgentSearchRow } from '@exile-workbench/store';
import {
  createTradeClient,
  toAgentAnswer,
  type AgentDoorOutcome,
  type AgentPriceDeps,
  type Bank,
  type TradeClientOf,
} from '@exile-workbench/trade';
import { always, fakeClientDeps, gameHarness } from '@exile-workbench/trade/testing';
import { onTestFinished } from 'vitest';
import { z } from 'zod';
import {
  LIFE_LINE,
  archivedRates,
  ladderInput,
  ninjaWith,
  storeHealth,
} from '../../ladder-ask.testing.ts';
import type { BaseContext, DaemonModule, ModuleRow, Peers } from '../../define-module.ts';
import { testModuleContext } from '../../module-context.testing.ts';
import { poe1PassOf } from '../../poe1-pass.testing.ts';
import { MODULES } from '../../modules.ts';
import { serveAgent } from './agent.testing.ts';
import { agentModule } from './index.ts';

export const LEAGUES = {
  poe1: LeagueIdSchema.parse('Mercenaries'),
  poe2: LeagueIdSchema.parse('Forbidden Rites'),
} as const;
export const ROUTES = {
  search: '/v1/agent/trade/search',
  price: '/v1/agent/price/item',
  rates: '/v1/agent/rates',
  ninja: '/v1/agent/ninja/prices',
  itemFilters: '/v1/agent/item/filters',
} as const;
type Door = keyof typeof ROUTES;
type Price = AgentPriceDeps['ask'];
type Line = { readonly stream: string; readonly line: unknown };

const AnyObject = z.record(z.string(), z.unknown());
const jsonOf = (text: string): Record<string, unknown> => {
  const parsed = parseJsonText(text);
  return AnyObject.parse(parsed.ok ? parsed.value : null);
};

/** The search fixture's PoE2 ask, its answer, and what GGG said for it. */
export const searchFixture = () => {
  const { poe2Request, poe2Response, poe2Upstream } = z
    .looseObject({
      poe2Request: AnyObject,
      poe2Response: AnyObject,
      poe2Upstream: z.object({ search: z.unknown(), fetch: z.unknown() }),
    })
    .parse(jsonOf(readFixture('packages/contracts/fixtures/agent/agent-trade-search.json')));
  const response = Object.fromEntries(
    Object.entries(poe2Response).filter(([k]) => k !== 'comment'),
  );
  return { request: poe2Request, response, upstream: poe2Upstream };
};

const answered = (value: unknown) =>
  always({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(JSON.stringify(value)),
  });

/** The pricing run's recorded ring run as the price module answers it. */
export const ringAnswer = (game: Game, league: LeagueId) => {
  const run = parseJson(
    readFixture('packages/contracts/fixtures/price/run-ring.json'),
    PriceRunSchema,
    'PriceRun',
  );
  if (!run.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return toPriceAnswer(
    { ...run.value, game, league },
    { cached: false, ageMinutes: 0, shown: { unit: 'chaos', price: null, band: null, info: null } },
  );
};
export const ringOf = (game: Game) => ringAnswer(game, LEAGUES[game]);

/** A rare ring with one sendable life line, as game data hands it. */
const inputOf = (game: Game): PricingInput => ({
  ...ladderInput({ game, league: LEAGUES[game], stats: [LIFE_LINE] }),
  aptFilters: {},
});

const gameDataOf = (game: Game): GameData => {
  const built = (): { readonly ok: true; readonly value: Rung0Outcome } => ({
    ok: true,
    value: { kind: 'input', input: inputOf(game), rung0Hash: 'r'.repeat(64), warnings: [] },
  });
  return {
    buildInput: built,
    buildListingInput: built,
    tradeTagToRefName: () => new Map(),
    tierTable: () => null,
    pseudoTables: () => null,
    ...(game === 'poe1'
      ? { poe1: { tierTable: () => null, request: (input, stats) => buildQuery(input, stats) } }
      : {}),
  };
};

/** agent_searches in memory: the newest search of a query inside the window, and the pages read from it. */
const memoryRows = () => {
  const rows: AgentSearchRow[] = [];
  return {
    insert: async (row: Omit<AgentSearchRow, 'id'>) => {
      rows.push({ ...row, id: rows.length + 1 });
      return Promise.resolve({ ok: true as const, value: rows.length });
    },
    newestAnchor: (w: { readonly sinceTs: number; readonly queryHash: string }) => ({
      ok: true as const,
      value:
        rows.findLast(
          (r) => r.resultIds !== null && r.queryHash === w.queryHash && r.ts >= w.sinceTs,
        ) ?? null,
    }),
    newestNear: () => ({ ok: true as const, value: [] }),
    rowsOf: (id: number) => ({
      ok: true as const,
      value: rows.filter((r) => r.id === id || r.replayOf === id).toReversed(),
    }),
  };
};

type Listed = { readonly id: string; readonly chaos: number };

/** GGG's answer to a fetch: the listings its path names, each seller its own. */
const fetchedFrom = (listed: readonly Listed[], path: string) => ({
  result: listed
    .filter(({ id }) => path.includes(id))
    .map(({ id, chaos }) => ({
      id,
      listing: {
        indexed: '2026-10-18T07:19:17Z',
        price: { type: '~price', amount: chaos, currency: 'chaos' },
        account: { name: `${id.slice(0, 6)}#0001` },
      },
      item: {},
    })),
});

/** The registry's price module over the world's trade clients: its real asks, flights and runs. */
const realPrice = (): DaemonModule => {
  const price = MODULES.find((m) => m.name === 'price');
  if (price === undefined) {
    throw new Error('no price module in the registry');
  }
  return { ...price, dependsOn: [] };
};

/** The ninja module's peer with rates and no pass: what a PoE2 ladder run reads of it. */
const ninjaPeer = (): NonNullable<Peers['ninja']> => ({
  ...ninjaWith(archivedRates(1_792_000_000_000)),
  priceExchange: () => ({ ok: false, error: { reason: 'no-rates', missing: [], text: 'none' } }),
  toAgentRates: () => null,
});

type Options = {
  /** The bank of both games' clients; absent = it grants every call. */
  readonly acquire?: Bank['acquire'];
  /** The price module's ask; absent = the recorded ring. */
  readonly price?: Price;
  /** The real price module over a site that lists these, cheapest first; absent = `price` or the recorded ring. */
  readonly listed?: readonly Listed[];
  /** Module rows forced to a state (`trade` off). */
  readonly states?: Readonly<Record<string, ModuleRow['state']>>;
};

/** The bank's grant: a real bank runs `onGranted` as it grants, and the hour counters count there. */
const granting: Bank['acquire'] = async (_req, _signal, hooks) => {
  hooks?.onGranted?.();
  return Promise.resolve({ kind: 'granted' });
};

const unused = async (): Promise<never> => Promise.reject(new Error('not used'));

/** A game's store: agent_searches in memory, the archive's lines kept in `lines`. */
const storeOver = (lines: Line[]): BaseContext['store'] => {
  const { store } = testModuleContext('agent');
  return {
    ...store,
    pricing: {
      ...store.pricing,
      recordAsk: async () => Promise.resolve({ ok: true, value: { rowId: 1 } }),
      cachedAnswer: () => ({ ok: true, value: null }),
    },
    health: () => storeHealth(),
    agent: {
      searches: memoryRows(),
      characters: { insert: unused, freshOf: () => ({ ok: true, value: null }) },
    },
    archive: {
      ...store.archive,
      writable: async () => Promise.resolve(true),
      appendLine: async (stream, line) => {
        lines.push({ stream, line });
        return Promise.resolve({ ok: true, value: { file: 'f', offset: 0, length: 1 } });
      },
    },
  };
};

/** The real agent module, the doors it provides and its stop kept for the test. */
export const keepingDoors = () => {
  const kept: { doors: Peers['agentDoors']; stop: (() => Promise<void>) | undefined } = {
    doors: undefined,
    stop: undefined,
  };
  const agent: DaemonModule = {
    ...agentModule,
    start: async (ctx, raw) => {
      const started = await agentModule.start(ctx, raw);
      kept.doors = started.provides?.agentDoors;
      kept.stop = started.stop;
      return started;
    },
  };
  return { agent, kept };
};

/** Both games' real clients over one fake GGG and one clock. */
const tradeSide = ({ listed, acquire = granting }: Options) => {
  const upstream =
    listed === undefined
      ? searchFixture().upstream
      : { search: { id: 'q1', result: listed.map((l) => l.id), total: listed.length } };
  const script: ReturnType<typeof answered> = async (req, signal) => {
    if (!req.path.includes('/fetch/')) {
      return answered(upstream.search)(req, signal);
    }
    const page = 'fetch' in upstream ? upstream.fetch : fetchedFrom(listed ?? [], req.path);
    return answered(page)(req, signal);
  };
  const ggg = { poe1: gameHarness('poe1', script), poe2: gameHarness('poe2', script) } as const;
  const { clock } = ggg.poe2;
  const clientOf = <G extends Game>(game: G): TradeClientOf<G> => {
    const { transport, archive, bank } = ggg[game];
    const deps = { transport, archive, clock, bank: { acquire, observe: bank.observe } };
    return createTradeClient(fakeClientDeps(deps), { game });
  };
  const clients: { readonly [G in Game]: TradeClientOf<G> } = {
    poe1: clientOf('poe1'),
    poe2: clientOf('poe2'),
  };
  /** The paths GGG was asked, both games'. */
  const paths = (): readonly string[] =>
    [...ggg.poe1.transport.calls, ...ggg.poe2.transport.calls].map((call) => call.path);
  return { clients, clock, paths };
};

/** The agent module over both games' doors: what GGG was sent, what was archived, and the clock all of it reads. */
export const worldOf = async (o: Options = {}) => {
  const { listed } = o;
  const { clients, clock, paths } = tradeSide(o);
  const lines: Line[] = [];
  const held = storeOver(lines);

  const ring: Price = async (ask) => Promise.resolve({ ok: true, value: ringOf(ask.game) });
  const { agent, kept } = keepingDoors();
  const served = await serveAgent({
    agent,
    states: o.states ?? {},
    trade: { tradeFor: (game) => clients[game], trade2: clients.poe2 },
    ninja: listed === undefined ? {} : { ninja: ninjaPeer() },
    replace: listed === undefined ? [] : [realPrice()],
    peers: {
      ...(listed === undefined ? { agentPrice: o.price ?? ring } : {}),
      ninjaPoe1: {
        latest: () => null,
        priors: () => [],
        asked: (league) => poe1PassOf(league, clock.wall.now() - 60_000),
        passAgeMs: () => null,
      },
    },
    leagueOf: (game) => LEAGUES[game],
    context: {
      store: held,
      storeFor: () => ({ ok: true, value: held }),
      poe2League: () => LEAGUES.poe2,
      gameData: { ok: true, value: gameDataOf('poe2') },
      gameDataOf: (game) => ({ ok: true, value: gameDataOf(game) }),
      clock: {
        ...testModuleContext('agent').clock,
        nowMs: clock.wall.now,
        monoMs: clock.mono.now,
        setTimer: clock.mono.setTimer,
      },
    },
  });
  onTestFinished(async () => served.app.close());
  const sent = (): number => paths().length;
  const { doors } = kept;
  if (doors === undefined) {
    throw new Error('the agent module provides no agentDoors');
  }
  return { served, doors, lines, clock, paths, sent };
};
export type World = Awaited<ReturnType<typeof worldOf>>;

/** What a door said: its status, its Retry-After and its body. */
export type Said = {
  readonly status: number;
  readonly retry: string | null;
  readonly body: unknown;
};

export const overRoute = async (w: World, door: Door, request: object): Promise<Said> => {
  const query = new URLSearchParams(Object.entries(request)).toString();
  const res = await w.served.call(
    door === 'rates'
      ? { method: 'GET', url: `${ROUTES.rates}?${query}` }
      : {
          method: 'POST',
          url: ROUTES[door],
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify(request),
        },
  );
  const retry = res.headers['retry-after'];
  return {
    status: res.statusCode,
    retry: retry ?? null,
    body: res.json(),
  };
};

/** The peer's outcome as its route would send it. */
export const said = (outcome: AgentDoorOutcome<unknown>): Said => {
  if (outcome.ok) {
    return { status: 200, retry: null, body: outcome.answer };
  }
  const { status, headers, body } = toAgentAnswer(outcome.failure, outcome.spend);
  return { status, retry: headers['Retry-After'] ?? null, body };
};

/** The hour's searches and fetches, as GET /v1/status reads them. */
export const hourOf = async (w: World): Promise<readonly [number, number]> => {
  const res = await w.served.call({ method: 'GET', url: '/v1/status' });
  const { agent } = z
    .looseObject({
      agent: z.looseObject({ searchesThisHour: z.number(), fetchesThisHour: z.number() }),
    })
    .parse(res.json());
  return [agent.searchesThisHour, agent.fetchesThisHour];
};

/** An acquire or an ask nobody answers until its signal aborts. */
export const untilAborted = async (signal: AbortSignal): Promise<undefined> =>
  new Promise((resolve) => {
    signal.addEventListener('abort', () => {
      resolve(undefined);
    });
  });
