// The ninja module (S8): the poe.ninja PoE2 job over the bank, the store and the clocks, its view for S4 and its /status parts.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { HubScreen, LeagueId } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import {
  independentRateOf,
  priceExchange,
  rateTableOf,
  toAgentRates,
} from '@exile-workbench/pricing';
import type { BankRequest, Grant } from '@exile-workbench/trade';
import { defineModule, type BaseContext, type GameView, type Peers } from '../../define-module.ts';
import { poe1EconomySourceOf } from './economy-poe1-source.ts';
import { registerEe2Routes } from './ee2-routes.ts';
import { createNinjaJob } from './ninja-job.ts';
import { registerEconomyRoute } from './routes-hub-economy.ts';
import { createNinjaStatus } from './status.ts';
import { uniquePricesOf } from './unique-prices.ts';

/** R9: only a PoE2 report that the game runs counts; unknown counts as not running. */
export const poe2Running = (game: GameView): boolean | null => {
  if (game.running === null || game.game === undefined) {
    return null;
  }
  return game.running && game.game === 'poe2';
};

/** The bank's acquire read per call: absent (no bank) is the refusal `stopped`. */
export const acquireOf =
  (peers: Peers) =>
  async (req: BankRequest, signal: AbortSignal): Promise<Grant> =>
    peers.bankAcquire === undefined
      ? Promise.resolve({ kind: 'stopped' })
      : peers.bankAcquire(req, signal);

/**
 * S37 R11 (10.12.2026): the rates fallback's exalted per divine of a PoE2 league, read per pass (rates-fallback
 * registers after this module); no module or nothing served = none, so the pass is stored unconfirmed.
 */
/**
 * The job's reads of other modules' peers, each at use: the independent rate (S37 R11) and the PoE2 league epoch (S16
 * A16, the price cache's one source): a pass from before the epoch is no rate and no history.
 */
const peerReadsOf = (peers: Pick<Peers, 'ratesFallback' | 'leagueEpochMs'>) => ({
  independentRate: independentRateFrom(peers),
  notBeforeMs: () => peers.leagueEpochMs?.('poe2') ?? null,
});

const independentRateFrom =
  (peers: Pick<Peers, 'ratesFallback'>) =>
  (league: LeagueId): number | null => {
    const fallback = peers.ratesFallback;
    return fallback === undefined ? null : independentRateOf(fallback.ratesOf(league));
  };

/** S6 Task 30: game-data's tradeTagToRefName for the job, none on a failed init (the pass store derives with an empty map, X23). */
export const tradeTagsOf = (
  gameData: BaseContext['gameData'],
): { readonly tradeTagToRefName?: GameData['tradeTagToRefName'] } =>
  gameData.ok ? { tradeTagToRefName: gameData.value.tradeTagToRefName } : {};

const NOT_BUILT = 'this page is not built yet';

/** S15c R17: the four Market screens, in the old nav order. */
const MARKET_SCREENS = [
  {
    id: 'economy',
    section: 'market',
    title: 'Economy',
    games: ['poe1', 'poe2'],
    noData: {},
  },
  { id: 'item', section: 'market', title: 'Item', games: ['poe1'], noData: { poe1: NOT_BUILT } },
  { id: 'dust', section: 'market', title: 'Dust', games: ['poe1'], noData: { poe1: NOT_BUILT } },
  {
    id: 'meta',
    section: 'market',
    title: 'Meta',
    games: ['poe1', 'poe2'],
    noData: { poe1: NOT_BUILT, poe2: NOT_BUILT },
  },
] as const satisfies readonly HubScreen[];

/** The PoE2 uniques whose lines differ from copy to copy, by the item table's own word; none on a failed init. */
const linesVaryIn = (gameData: BaseContext['gameData']): ((name: string) => boolean) => {
  const names = gameData.ok ? (gameData.value.itemNames?.() ?? []) : [];
  const varying = new Set(names.flatMap((n) => (n.linesVary === true ? [n.refName] : [])));
  return (name) => varying.has(name);
};

/** S15c R12, R16, R17: the Economy lines over the stored passes, then the Market screens. The clock adapter's sleep(0) is one event-loop turn between two parses (the lint rule refuses setImmediate, D-S15c-X3). */
const registerMarket = async (ctx: BaseContext): Promise<void> => {
  await registerEconomyRoute(ctx.routes, {
    newest: ctx.store.ninja.newest,
    league: ctx.poe2League,
    yieldTurn: async () => ctx.clock.sleep(0),
    notBeforeMs: () => ctx.peers.leagueEpochMs?.('poe2') ?? null,
    linesVary: linesVaryIn(ctx.gameData),
    // S31 R9, read per request: ninja-poe1 registers after this module.
    poe1: poe1EconomySourceOf(ctx),
  });
  for (const screen of MARKET_SCREENS) {
    ctx.hub.screen(screen);
  }
};

/** S48 R45: what a plugin asks of the stored passes. */
const storedPricesOf = (ctx: BaseContext): NonNullable<Peers['uniquePrices']> =>
  uniquePricesOf({
    store: ctx.store.ninja,
    league: ctx.poe2League,
    notBeforeMs: peerReadsOf(ctx.peers).notBeforeMs,
    linesVary: linesVaryIn(ctx.gameData),
  });

// S6 Task 30: the configured league from the context; a failed game-data init leaves tradeTagToRefName absent, the pass store derives with an empty map (X23).
export const ninjaModule = defineModule({
  name: 'ninja',
  optional: true,
  dependsOn: ['bank', 'presence', 'jobs'],
  settings: z.strictObject({ enabled: z.boolean().default(true) }),
  register: async (ctx) => {
    const { enabled } = ctx.settings;
    const job = createNinjaJob({
      // S10 R2: the job lives in the jobs module's registry, so its row is that module's `workers` peer.
      define: ctx.jobs.define,
      clock: { now: ctx.clock.monoMs, setTimer: ctx.clock.setTimer },
      wallMs: ctx.clock.nowMs,
      rng: ctx.clock.random,
      league: ctx.poe2League,
      ...tradeTagsOf(ctx.gameData),
      enabled: () => enabled,
      gameRunning: () => poe2Running(ctx.peers.game()),
      acquire: acquireOf(ctx.peers),
      observe: (o) => ctx.peers.bankObserve?.(o),
      transport: ctx.trade.ninja,
      archive: ctx.store.archive,
      store: ctx.store.ninja,
      newId: randomUUID,
      ...peerReadsOf(ctx.peers),
      logger: {
        info: (fields) => {
          ctx.logger.info(fields);
        },
        warn: (fields) => {
          ctx.logger.warn(fields);
        },
      },
    });
    const status = createNinjaStatus({ league: ctx.poe2League, passAgeOf: job.passAgeOf });
    // S17 R20-R23: the EE2 reads, behind the daemon's token, over the view, the stored payload and the job's blob memo.
    await registerEe2Routes(ctx.routes, {
      view: job.view,
      payloadOf: ctx.store.ninja.payloadOf,
      blobOf: job.blobOf,
      logger: {
        warn: (fields) => {
          ctx.logger.warn(fields);
        },
      },
    });
    await registerMarket(ctx);
    job.start();
    return {
      // S10 R14: the daemon's close waits for the job's stop.
      stop: job.stop,
      provides: {
        ninja: {
          view: job.view,
          rateTableOf,
          priceExchange,
          toAgentRates,
          passAgeMs: status.passAgeMs,
          uniquesAgeMs: () => {
            const league = ctx.poe2League();
            return league === null ? null : job.uniquesAgeOf(league);
          },
        },
        uniquePrices: storedPricesOf(ctx),
      },
    };
  },
});
