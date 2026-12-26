// The shop-watch module (S12a, S28 R3): one job per game over that game's trade client, league and shop-watch store, and
// the shopWatch peers S12b and S12c read the user's shop through (shopWatchFor, shopWatch = PoE2's).
import { unlessUnlisted } from '../../league-listed.ts';
import type { Game, LeagueId } from '@exile-workbench/contracts';
import type { ShopPollView, ShopWatchPeer, ShopWatchStore } from '@exile-workbench/store';
import type { M2Job } from '@exile-workbench/workers';
import { defineModule, type BaseContext } from '../../define-module.ts';
import { jobLogOf } from '../../job-log.ts';
import { createShopWatchPeer } from './peer.ts';
import { ShopWatchSettingsSchema } from './settings.ts';
import {
  createShopTick,
  SHOP_ORIGIN_POE1,
  shopWatchJobSpec,
  type ShopTickDeps,
} from './shop-job.ts';
import { SHOP_ORIGIN } from './walk.ts';

/** How far back define looks for the newest baseline row (hourly polls: about four days). */
const BASELINE_LOOKBACK = 100;

type Logger = Pick<ShopTickDeps['log'], 'warn'>;

/** R27: the newest baseline row at define; a read error starts with none and warns. */
const initialBaseline = (
  store: Pick<ShopWatchStore, 'newestPolls'>,
  target: { readonly league: LeagueId | null; readonly account: string | null },
  log: Logger,
): ShopPollView | null => {
  const { league, account } = target;
  if (league === null || account === null) {
    return null;
  }
  const read = store.newestPolls(league, account, BASELINE_LOOKBACK);
  if (!read.ok) {
    log.warn({ event: 'shop-watch.baseline-unread', detail: read.error.detail });
    return null;
  }
  return read.value.find((row) => row.baseline) ?? null;
};

/** One game's parts: everything its job reads, never the other game's. */
type Shop = Pick<ShopTickDeps, 'origin' | 'trade2' | 'store' | 'league' | 'log'> & {
  readonly game: Game;
  readonly enabled: () => boolean;
};

const shopJobOf = (
  ctx: BaseContext,
  shop: Shop,
): { readonly job: M2Job; readonly peer: ShopWatchPeer; readonly ready: boolean } => {
  const { store, league, log } = shop;
  const account = (): string | null => ctx.ownAccounts().find((name) => name !== '') ?? null;
  const peer = createShopWatchPeer({
    store,
    account,
    initial: initialBaseline(store, { league: league(), account: account() }, log),
  });
  const { game, enabled, ...parts } = shop;
  const tick = createShopTick({
    ...parts,
    ownAccounts: ctx.ownAccounts,
    sleep: async (ms, signal) => ctx.clock.sleep(ms, signal),
    wallMs: ctx.clock.nowMs,
    onCommitted: peer.committed,
  });
  const job = ctx.jobs.define(
    shopWatchJobSpec({ game, enabled: unlessUnlisted(ctx.peers, game, enabled), tick }),
  );
  job.start();
  return {
    job,
    peer: { account: peer.account, listings: peer.listings, lastBaseline: peer.lastBaseline },
    // Review S3: with no own account or league the job only skips; league and accounts are the start's settings.
    ready: league() !== null && account() !== null,
  };
};

/** S28 R3, R9: PoE1's job exactly while its store opened at start. */
const poe1ShopOf = (
  ctx: BaseContext,
  enabled: () => boolean,
): ReturnType<typeof shopJobOf> | null => {
  const store = ctx.storeFor?.('poe1');
  return store?.ok === true
    ? shopJobOf(ctx, {
        game: 'poe1',
        origin: SHOP_ORIGIN_POE1,
        trade2: () => ctx.peers.tradeFor?.('poe1'),
        store: store.value.shopWatch,
        league: () => ctx.leagueOf?.('poe1') ?? null,
        log: jobLogOf(ctx, { game: 'poe1' }),
        enabled,
      })
    : null;
};

export const shopWatchModule = defineModule({
  name: 'shop-watch',
  optional: true,
  dependsOn: ['jobs', 'bank', 'trade'],
  settings: ShopWatchSettingsSchema,
  register: async (ctx) => {
    const { enabled, poe1Enabled } = ctx.settings;
    const poe2 = shopJobOf(ctx, {
      game: 'poe2',
      trade2: () => ctx.peers.trade2,
      store: ctx.store.shopWatch,
      league: ctx.poe2League,
      log: jobLogOf(ctx, {}),
      enabled: () => enabled,
    });
    const poe1 = poe1ShopOf(ctx, () => poe1Enabled);
    const jobs = poe1 === null ? [poe2.job] : [poe2.job, poe1.job];
    // S2 R34: the enabled jobs that can run share one reserved background search; settings are the start's, so is this.
    ctx.peers.bankKeepSearch?.([
      ...(enabled && poe2.ready ? [SHOP_ORIGIN] : []),
      ...(poe1 !== null && poe1Enabled && poe1.ready ? [SHOP_ORIGIN_POE1] : []),
    ]);
    return Promise.resolve({
      // S10 R14: the daemon's close waits for the jobs' stops.
      stop: async () => {
        await Promise.all(jobs.map(async (job) => job.stop()));
      },
      provides: {
        shopWatch: poe2.peer,
        shopWatchFor: (game: Game) => (game === 'poe1' ? poe1?.peer : poe2.peer),
      },
    });
  },
});
