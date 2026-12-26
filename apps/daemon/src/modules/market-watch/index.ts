// The market-watch module (S12b, S28 R4): one job per game reprices the user's unsold listings off that game's shop peer and
// price store API, and GET /my-market answers each listing's band, verdict and next cut.
import type { Game, LeagueId } from '@exile-workbench/contracts';
import {
  MAX_SEARCHES,
  maxReplaySearches,
  runPricing,
  type RateTable,
} from '@exile-workbench/pricing';
import type { OwnListing, SalesWatchPeer, ShopWatchPeer } from '@exile-workbench/store';
import type { M2Job, TickOutcome } from '@exile-workbench/workers';
import { defineModule, type BaseContext } from '../../define-module.ts';
import { poe1LiquidityOf } from '../../poe1-liquidity.ts';
import { poe1RunParts, poe1WorkerRates } from '../../poe1-run-parts.ts';
import { coldStart, type ColdStartDeps } from './cold-start.ts';
import { unlessUnlisted } from '../../league-listed.ts';
import { passLineOf } from '../../pass-line.ts';
import { enabledOf, marketWatchJobSpec } from './job.ts';
import { missed, type PassResult } from './pass.ts';
import { replayPass } from './replay-pass.ts';
import { registerMyMarketItemsRoute } from './routes-hub-my-market.ts';
import { registerMyMarketRoute } from './routes-my-market.ts';
import { MarketWatchSettingsSchema, type MarketWatchSettings } from './settings.ts';
import {
  buildListingInputOf,
  marketWatchPorts,
  type BuildListingInput,
  type MarketWatchPorts,
} from './store-adapter.ts';
import { tick, type TickDeps } from './tick.ts';
import { gateMsOf, MARKET_WATCH_ORIGIN_POE1, searchRoomOf, tradeDeps } from './trade-deps.ts';

/** The cold start's trade options: EE2's app collapse, as the price module's default section (PoE1's route the same). */
const TRADE_OPTIONS = { collapse: 'app', currency: null, listed: null } as const;

type Ctx = BaseContext;

/** What one tick's passes send through and read, of this moment. */
type Sources = {
  readonly trade: ReturnType<typeof tradeDeps>;
  readonly rates: () => RateTable | null;
  /** The miss of a replay with no rates, asked before it sends; absent = the replay sends and judges the rates itself (PoE2). */
  readonly unpriced?: string;
  readonly cold: Pick<ColdStartDeps, 'ninja' | 'poe1' | 'tierTable' | 'pseudoTables' | 'liquidity'>;
};

/** One game's parts: everything its job reads, never the other game's. Each peer is read at each use. */
type Side = {
  readonly game: Game;
  /** What each of the job's lines carries beyond its own fields. */
  readonly logged: Readonly<Record<string, unknown>>;
  /** Both passes' row origin, absent = ROW_ORIGIN (S28 R4). */
  readonly origin?: string;
  readonly section: () => boolean;
  readonly league: () => LeagueId | null;
  readonly shop: () => ShopWatchPeer | undefined;
  readonly sales: () => SalesWatchPeer | undefined;
  readonly store: Pick<Ctx['store'], 'marketWatch' | 'pricing' | 'archive' | 'health'>;
  readonly buildListingInput: BuildListingInput | null;
  /** Null while the trade client or (PoE2) the ninja module is absent, the text its miss. */
  readonly sources: (league: LeagueId) => Sources | { readonly absent: string };
};

const accountOf = (side: Side) => (): string | null => side.shop()?.account() ?? null;

/** The ports over a side: the shop through the peer, so a shop-watch that failed answers a read error. */
const portsOf = (side: Side): MarketWatchPorts =>
  marketWatchPorts({
    shopWatch: {
      account: accountOf(side),
      listings: (league, o) =>
        side.shop()?.listings(league, o) ?? {
          ok: false,
          error: { code: 'store.read', detail: 'no shop-watch module' },
        },
    },
    salesWatch: side.sales,
    marketWatch: side.store.marketWatch,
    pricing: side.store.pricing,
    archive: side.store.archive,
    // E-S12b-6: a listing with no stored run is priced from its trade2 row, D-S12b-X1 closed.
    buildListingInput: side.buildListingInput,
  });

/** The PoE2 side: the ctx members and peers S12b names. */
const poe2SideOf = (ctx: Ctx, section: () => boolean): Side => ({
  game: 'poe2',
  logged: {},
  section,
  league: ctx.poe2League,
  shop: () => ctx.peers.shopWatch,
  sales: () => ctx.peers.salesWatch,
  store: ctx.store,
  buildListingInput: buildListingInputOf(ctx.gameData, (league) =>
    passLineOf(ctx.peers.ninja, league),
  ),
  sources: (league) => {
    const { trade2, ninja } = ctx.peers;
    if (trade2 === undefined || ninja === undefined) {
      return { absent: 'no trade2 client or no ninja module' };
    }
    return {
      trade: tradeDeps(trade2, league),
      rates: () => ninja.rateTableOf(ninja.view(league)),
      cold: {
        ninja,
        tierTable: () => (ctx.gameData.ok ? ctx.gameData.value.tierTable() : null),
        // S13 R39: as the price module (price/index.ts), the oracle's pseudo reader.
        pseudoTables: () => (ctx.gameData.ok ? ctx.gameData.value.pseudoTables() : null),
        // S13 R21: as the price module, the peer read at each use, an absent module the M1 path.
        liquidity: (l, category) => ctx.peers.liquidity?.view(l, category) ?? { view: new Map() },
      },
    };
  },
});

/** S28 R4: the PoE1 side, while its store is open; its cold start ranks by PoE1's learned view (S30 R4). */
export const poe1SideOf = (ctx: Ctx, section: () => boolean): Side | undefined => {
  const store = ctx.storeFor?.('poe1');
  if (store?.ok !== true) {
    return undefined;
  }
  const gameData = ctx.gameDataOf?.('poe1');
  return {
    game: 'poe1',
    logged: { game: 'poe1' },
    origin: MARKET_WATCH_ORIGIN_POE1,
    section,
    league: () => ctx.leagueOf?.('poe1') ?? null,
    shop: () => ctx.peers.shopWatchFor?.('poe1'),
    sales: () => ctx.peers.salesWatchFor?.('poe1'),
    store: store.value,
    // R4a: absent or failed PoE1 game data is no-input.
    buildListingInput: gameData === undefined ? null : buildListingInputOf(gameData),
    sources: (league) => {
      const client = ctx.peers.tradeFor?.('poe1');
      return client === undefined
        ? { absent: 'no PoE1 trade client' }
        : {
            trade: tradeDeps(client, league, MARKET_WATCH_ORIGIN_POE1),
            rates: () => poe1WorkerRates(ctx)(league),
            unpriced: 'no PoE1 pass of the last 24 h',
            cold: {
              poe1: poe1RunParts(ctx),
              tierTable: () => null,
              pseudoTables: () => (gameData?.ok === true ? gameData.value.pseudoTables() : null),
              liquidity: poe1LiquidityOf(ctx.peers),
            },
          };
    },
  };
};

/** One tick's passes over the side's sources of this moment, or the miss when one is absent. */
const passesOf = (
  ctx: Ctx,
  side: Side & { readonly ports: MarketWatchPorts; readonly searchRoom: () => number },
  signal: AbortSignal,
): Pick<TickDeps, 'replay' | 'coldStart'> => {
  const unavailable = (why: string) => async (): Promise<PassResult> =>
    Promise.resolve(missed('off', why));
  const league = side.league();
  const sources = league === null ? { absent: 'no league' } : side.sources(league);
  if (league === null || 'absent' in sources) {
    const none = unavailable('absent' in sources ? sources.absent : 'no league');
    return { replay: none, coldStart: none };
  }
  const common = {
    ...(side.origin === undefined ? {} : { origin: side.origin }),
    league,
    nowMs: ctx.clock.nowMs,
    runId: ctx.clock.runId,
    ownAccounts: ctx.ownAccounts,
    ports: side.ports,
    trade: {
      ...sources.trade,
      delay: ctx.clock.sleep,
      gateMs: gateMsOf(ctx.peers.bankStatus),
      signal,
    },
  };
  const logger = {
    warn: (obj: Readonly<Record<string, unknown>>, msg: string) => {
      ctx.logger.warn({ ...obj, ...side.logged }, msg);
    },
  };
  return {
    replay: async (listing: OwnListing, source, underLowSinceMs) =>
      sources.unpriced !== undefined && sources.rates() === null
        ? missed('off', sources.unpriced)
        : replayPass(listing, source, { ...common, underLowSinceMs, rates: sources.rates, logger }),
    coldStart: async (listing: OwnListing, underLowSinceMs, passMisses) =>
      coldStart(listing, {
        ...common,
        ...sources.cold,
        logger,
        maxSearches: side.searchRoom(),
        underLowSinceMs,
        passMisses,
        tradeOptions: TRADE_OPTIONS,
        storeWritable: () => side.store.health().writable,
        runPricing,
      }),
  };
};

type MarketJob = { readonly job: M2Job; readonly ports: MarketWatchPorts };

export const marketJobOf = (ctx: Ctx, side: Side): MarketJob => {
  const ports = portsOf(side);
  const searchRoom = searchRoomOf(() => ctx.peers.bankStatus()?.backgroundSearches);
  const runTick = async (signal: AbortSignal): Promise<TickOutcome> =>
    tick({
      ports,
      league: side.league,
      nowMs: ctx.clock.nowMs,
      replayFits: () => searchRoom() >= maxReplaySearches(side.game),
      coldStartFits: () => searchRoom() >= MAX_SEARCHES,
      ...passesOf(ctx, { ...side, ports, searchRoom }, signal),
      log: {
        info: (line) => {
          ctx.logger.info(side.logged, line);
        },
      },
    });
  const job = ctx.jobs.define(
    marketWatchJobSpec({
      game: side.game,
      enabled: unlessUnlisted(
        ctx.peers,
        side.game,
        enabledOf({ section: side.section, league: side.league, account: accountOf(side) }),
      ),
      tick: runTick,
    }),
  );
  return { job, ports };
};

const registerRoutes = async (
  ctx: Ctx,
  sides: {
    readonly poe2: MarketWatchPorts;
    readonly poe1: MarketWatchPorts | undefined;
    readonly settings: MarketWatchSettings;
  },
): Promise<void> => {
  const { poe2, poe1, settings } = sides;
  await registerMyMarketRoute(ctx.routes, {
    ports: poe2,
    ...(poe1 === undefined ? {} : { poe1Ports: poe1 }),
    settings: () => settings,
    nowMs: ctx.clock.nowMs,
    log: {
      warn: (obj, msg) => {
        ctx.logger.warn(obj, msg);
      },
    },
  });
  await registerMyMarketItemsRoute(ctx.routes, {
    listings: poe2.listings,
    archiveRead: poe2.archiveRead,
    ...(poe1 === undefined ? {} : { poe1 }),
    log: (line) => {
      ctx.logger.warn(line);
    },
  });
};

export const marketWatchModule = defineModule({
  name: 'market-watch',
  optional: true,
  dependsOn: ['jobs', 'bank', 'trade', 'ninja', 'shop-watch'],
  settings: MarketWatchSettingsSchema,
  register: async (ctx) => {
    const settings = ctx.settings;
    const poe2 = marketJobOf(
      ctx,
      poe2SideOf(ctx, () => settings.enabled),
    );
    const poe1Side = poe1SideOf(ctx, () => settings.poe1Enabled);
    const poe1 = poe1Side === undefined ? undefined : marketJobOf(ctx, poe1Side);
    await registerRoutes(ctx, { poe2: poe2.ports, poe1: poe1?.ports, settings });
    ctx.hub.screen({
      id: 'my-market',
      section: 'sell',
      title: 'My market',
      games: ['poe1', 'poe2'],
      noData: {},
    });
    const jobs = poe1 === undefined ? [poe2.job] : [poe2.job, poe1.job];
    for (const job of jobs) {
      job.start();
    }
    // S10 R14: the daemon's close waits for the jobs' stops.
    return {
      stop: async () => {
        await Promise.all(jobs.map(async (job) => job.stop()));
      },
    };
  },
});
