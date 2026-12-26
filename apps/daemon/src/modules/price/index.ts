// The price module (S6, S23 R34): POST /price over each game's game data, S4's pipeline and the game's pricing store.
import {
  CurrencyIdSchema,
  PRICE_PROGRESS_KIND,
  type Game,
  type LeagueId,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import { runPricing } from '@exile-workbench/pricing';
import { SEND_ABORT } from '@exile-workbench/trade';
import { defineModule, type BaseContext } from '../../define-module.ts';
import { createInFlight } from '../../in-flight.ts';
import { poe1LiquidityOf } from '../../poe1-liquidity.ts';
import { poe1RunParts } from '../../poe1-run-parts.ts';
import { createPaidAsk } from './ask.ts';
import type { ProgressDeps } from './progress.ts';
import { refusalReply } from './refusal.ts';
import { agentPriceOf } from './agent-price.ts';
import { uniquesOnBaseOf } from './ninja-uniques.ts';
import { heldLiveStatIds, withLiveStatsRun } from './live-stats.ts';
import { registerPriceRoute, type Poe1RouteDeps, type PriceRouteDeps } from './route.ts';
import { listedLeaguesOf, poe1LeagueIds, poe2LeagueIds } from './unlisted-league.ts';
import { leagueUnlisted } from '../../league-listed.ts';

/** The spec's TradeOptions: how EE2 builds the trade query of an item. */
const TradeOptionsSchema = z.strictObject({
  collapse: z.enum(['api', 'app']),
  currency: CurrencyIdSchema.nullable(),
  listed: z.string().nullable(),
});

const PriceSettingsSchema = z.strictObject({
  trade: TradeOptionsSchema.default({ collapse: 'app', currency: null, listed: null }),
});

type TradeOf = z.infer<typeof TradeOptionsSchema>;

/** S16 R7: `price.trade` of the published section per call, the start value while the section fails the schema (logged once until it reads again). */
const tradeReaderOf = (deps: {
  readonly section: () => unknown;
  readonly start: TradeOf;
  readonly warn: (fields: object, msg: string) => void;
}): (() => TradeOf) => {
  const state = { warned: false };
  return () => {
    const parsed = PriceSettingsSchema.safeParse(deps.section() ?? {});
    if (parsed.success) {
      state.warned = false;
      return parsed.data.trade;
    }
    if (!state.warned) {
      state.warned = true;
      deps.warn({ issue: parsed.error.issues[0]?.message ?? 'invalid' }, 'price.trade-unreadable');
    }
    return deps.start;
  };
};

/** S21 R13: each waiting ask's frame, as telemetry on the Hub bus; the PoE2 and PoE1 paid asks share it (S23 W1). */
const progressOf = (ctx: BaseContext): ProgressDeps => ({
  publish: (data) => {
    ctx.bus.telemetry(PRICE_PROGRESS_KIND, data);
  },
  warn: (fields, msg) => {
    ctx.logger.warn(fields, msg);
  },
});

/**
 * S23 R34: the PoE1 route's parts: `gameDataOf('poe1')`, `leagueOf('poe1')`, `storeFor('poe1')`, `tradeFor('poe1')`, the
 * stored pass, the PoE1 policy's ports and, S30 R3, PoE1's learned liquidity.
 */
/** S16 R45: the settings module's league watch, read per ask; no watch or an unknown list is never 
ot listed. */
const poe1RouteOf = (ctx: BaseContext, signal: AbortSignal): Poe1RouteDeps => {
  const store = ctx.storeFor?.('poe1') ?? {
    ok: false,
    error: { code: 'store.unavailable', game: 'poe1' },
  };
  const gameData = ctx.gameDataOf?.('poe1') ?? { ok: false, error: 'no PoE1 game data' };
  const base = {
    gameData,
    league: () => ctx.leagueOf?.('poe1') ?? null,
    notListed: (game: Game) => leagueUnlisted(ctx.peers, game),
    rates: (league: LeagueId) => ctx.peers.ninjaPoe1?.asked(league)?.pass.rates ?? null,
    nowMs: ctx.clock.nowMs,
    rng: ctx.clock.runId,
  };
  if (!store.ok) {
    return { ...base, store: { ok: false, error: store.error.code }, paid: refusedPaid };
  }
  const s = store.value;
  const paid = createPaidAsk({
    recordAsk: s.pricing.recordAsk,
    cachedAnswer: s.pricing.cachedAnswer,
    nowMs: ctx.clock.nowMs,
    health: s.health,
    tierTable: () => null,
    pseudoTables: () => (gameData.ok ? gameData.value.pseudoTables() : null),
    ninja: undefined,
    trade2: ctx.peers.tradeFor?.('poe1'),
    bankStatus: ctx.peers.bankStatus,
    ownAccounts: ctx.ownAccounts,
    clock: ctx.clock,
    signal,
    runPricing,
    // S13 R21, R15 for PoE1: the peer is read at each use, so no PoE1 drain is the M1 path.
    liquidity: poe1LiquidityOf(ctx.peers),
    learned: () => ctx.peers.liquidityFor?.('poe1')?.learnSoon(),
    info: (fields, msg) => {
      ctx.logger.info(fields, msg);
    },
    progress: progressOf(ctx),
    poe1: poe1RunParts(ctx),
    listedLeagues: listedLeaguesOf(ctx.peers.tradeFor?.('poe1')?.leagues, poe1LeagueIds),
    leagueEpochMs: () => ctx.peers.leagueEpochMs?.('poe1') ?? null,
  });
  return { ...base, store: { ok: true, value: s.pricing }, paid };
};

/** The paid ask of a route with no PoE1 store: never reached, the route answers 503 first. */
const refusedPaid: Poe1RouteDeps['paid'] = async () =>
  Promise.resolve({
    ok: false,
    error: refusalReply('store-unavailable', 'the PoE1 store is unavailable'),
  });

/** S6 R49, R50: poe.ninja's stored prices of uniques; a failed read is logged and the answer goes without them. */
const storedUniquesOf = (ctx: BaseContext): PriceRouteDeps['uniquesOnBase'] =>
  uniquesOnBaseOf({
    uniquePrices: ctx.peers.uniquePrices,
    unread: (error) => {
      ctx.logger.warn({ err: error }, 'price.unique-prices-unread');
    },
  });

export const priceModule = defineModule({
  name: 'price',
  // The registry order only: an optional liquidity that failed never stops price (plan decision P11).
  dependsOn: ['ninja', 'trade', 'liquidity'],
  optional: false,
  settings: PriceSettingsSchema,
  register: async (ctx) => {
    // S6 failure matrix: a failed EE2 init marks price failed, its route stays and answers 502 upstream.
    if (!ctx.gameData.ok) {
      ctx.status.fail(new Error(ctx.gameData.error));
    }
    // S4 inputs `signal`: the daemon's stop ends a run; a client's hang-up ends it only when no other caller waits (R23a).
    const stopping = new AbortController();
    const { gameData } = ctx;
    const routeDeps = {
      asks: createInFlight(),
      poe1: poe1RouteOf(ctx, stopping.signal),
      gameData,
      league: ctx.poe2League,
      notListed: (game: Game) => leagueUnlisted(ctx.peers, game),
      trade: tradeReaderOf({
        section: () => ctx.settingsFile.read()['price'],
        start: ctx.settings.trade,
        warn: (fields, msg) => {
          ctx.logger.warn(fields, msg);
        },
      }),
      ninja: ctx.peers.ninja,
      ratesFallback: ctx.peers.ratesFallback,
      uniquesOnBase: storedUniquesOf(ctx),
      recordAsk: ctx.store.pricing.recordAsk,
      nowMs: ctx.clock.nowMs,
      rng: ctx.clock.runId,
      paid: createPaidAsk({
        recordAsk: ctx.store.pricing.recordAsk,
        cachedAnswer: ctx.store.pricing.cachedAnswer,
        nowMs: ctx.clock.nowMs,
        health: ctx.store.health,
        // The route reaches a paid ask only once game-data built its input.
        tierTable: () => (gameData.ok ? gameData.value.tierTable() : null),
        pseudoTables: () => (gameData.ok ? gameData.value.pseudoTables() : null),
        ninja: ctx.peers.ninja,
        ratesFallback: ctx.peers.ratesFallback,
        trade2: ctx.peers.trade2,
        bankStatus: ctx.peers.bankStatus,
        ownAccounts: ctx.ownAccounts,
        clock: ctx.clock,
        signal: stopping.signal,
        // D1: PoE2's held stats list; the PoE1 client reads no trade data (S22 scope.out), so PoE1 runs unwrapped.
        runPricing: withLiveStatsRun(runPricing, heldLiveStatIds(ctx.peers.trade2?.tradeData)),
        // S13 R21, R15: the peer is read at each use, so a liquidity module that failed is the M1 path.
        liquidity: (league, category) =>
          ctx.peers.liquidity?.view(league, category) ?? { view: new Map() },
        learned: () => ctx.peers.liquidity?.learnSoon(),
        info: (fields, msg) => {
          ctx.logger.info(fields, msg);
        },
        progress: progressOf(ctx),
        listedLeagues: listedLeaguesOf(ctx.peers.trade2?.leagues, poe2LeagueIds),
        leagueEpochMs: () => ctx.peers.leagueEpochMs?.('poe2') ?? null,
      }),
    } satisfies PriceRouteDeps;
    await registerPriceRoute(ctx.routes, routeDeps);
    return {
      // S34 R19: the agent door asks through the route's own paid asks (one cache, one flight per game).
      provides: { agentPrice: agentPriceOf(routeDeps), pricing: routeDeps.asks.any },
      stop: async () => {
        stopping.abort(SEND_ABORT.stopped);
        return Promise.resolve();
      },
    };
  },
});

// S13 AC14: compose-learning.test.ts hands the paid ask the liquidity peer as the root does.
export { createPaidAsk } from './ask.ts';
// S25 AC4: two-stores.e2e seeds a cached run under the key the route reads.
export { ownAccountsKey } from './cache-key.ts';
