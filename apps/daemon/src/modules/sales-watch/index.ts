// The sales-watch module (S12c, S28 R5): one job per game over that game's history call and sales-watch store, GET /sales,
// and the salesWatch peers every reader of "sold" calls (R15; salesWatchFor, salesWatch = PoE2's).
import { unlessUnlisted } from '../../league-listed.ts';
import type { Game } from '@exile-workbench/contracts';
import type { SalesWatchPeer, SalesWatchStore, ShopWatchPeer } from '@exile-workbench/store';
import type { M2Job } from '@exile-workbench/workers';
import { defineModule, type BaseContext } from '../../define-module.ts';
import { poe1WorkerRates } from '../../poe1-run-parts.ts';
import { jobLogOf } from '../../job-log.ts';
import { headroomGate } from './headroom.ts';
import { salesWatchJobSpec } from './job.ts';
import { createSalesWatchPeer } from './peer.ts';
import { registerSalesRoute } from './routes-sales.ts';
import { SalesWatchSettingsSchema } from './settings.ts';
import { createSalesTick, SALES_ORIGIN_POE1, type SalesTickDeps } from './tick.ts';

/** One game's parts: everything its job reads, never the other game's. */
type Sales = Pick<
  SalesTickDeps,
  'origin' | 'history' | 'league' | 'rates' | 'shopWatch' | 'log'
> & {
  readonly game: Game;
  readonly store: SalesWatchStore;
  /** The section's switch and a configured league (D-S12cP-10: background.enabled is the bank's). */
  readonly enabled: () => boolean;
  /** The tick's own switch: `enabled`, or the section's alone so that no league names its skip reason. */
  readonly tickEnabled: () => boolean;
  /** R6: whether the other game's job is enabled. */
  readonly otherEnabled: () => boolean;
};

type SalesJob = {
  readonly job: M2Job;
  readonly peer: SalesWatchPeer;
  readonly side: {
    readonly store: SalesWatchStore;
    readonly shopWatch: () => ShopWatchPeer | undefined;
  };
};

const salesJobOf = (ctx: BaseContext, sales: Sales): SalesJob => {
  const { game, enabled, tickEnabled, otherEnabled, ...parts } = sales;
  const tick = createSalesTick({
    ...parts,
    headroom: () =>
      headroomGate({ otherEnabled: otherEnabled(), status: () => ctx.peers.bankStatus() }),
    enabled: tickEnabled,
    wallMs: ctx.clock.nowMs,
  });
  const job = ctx.jobs.define(
    salesWatchJobSpec({ game, enabled: unlessUnlisted(ctx.peers, game, enabled), tick }),
  );
  job.start();
  const side = { store: sales.store, shopWatch: sales.shopWatch };
  return { job, peer: createSalesWatchPeer(side), side };
};

type Enabled = { readonly poe1: () => boolean; readonly poe2: () => boolean };

const poe2SalesOf = (ctx: BaseContext, enabled: Enabled): SalesJob =>
  salesJobOf(ctx, {
    game: 'poe2',
    history: () => ctx.peers.trade2?.history,
    store: ctx.store.salesWatch,
    shopWatch: () => ctx.peers.shopWatch,
    league: ctx.poe2League,
    rates: (league) => {
      const ninja = ctx.peers.ninja;
      return ninja === undefined ? null : ninja.rateTableOf(ninja.view(league));
    },
    log: jobLogOf(ctx, {}),
    enabled: enabled.poe2,
    tickEnabled: enabled.poe2,
    otherEnabled: enabled.poe1,
  });

const poe1SalesOf = (
  ctx: BaseContext,
  o: { readonly store: SalesWatchStore; readonly section: boolean; readonly enabled: Enabled },
): SalesJob => {
  const log = jobLogOf(ctx, { game: 'poe1' });
  return salesJobOf(ctx, {
    game: 'poe1',
    origin: SALES_ORIGIN_POE1,
    history: () => ctx.peers.tradeFor?.('poe1')?.history,
    store: o.store,
    // R10: read inside the tick, the peer of PoE1's shop only.
    shopWatch: () => ctx.peers.shopWatchFor?.('poe1'),
    league: () => ctx.leagueOf?.('poe1') ?? null,
    rates: poe1WorkerRates(ctx),
    log,
    enabled: o.enabled.poe1,
    tickEnabled: () => o.section,
    otherEnabled: o.enabled.poe2,
  });
};

/** S28 R5: PoE1's job exactly while its store opened at start; with none, its enabled reads false for PoE2's gate. */
const jobsOf = (
  ctx: BaseContext,
  section: { readonly enabled: boolean; readonly poe1Enabled: boolean },
): { readonly poe2: SalesJob; readonly poe1: SalesJob | undefined } => {
  const store = ctx.storeFor?.('poe1');
  const poe1On = store?.ok === true && section.poe1Enabled;
  const enabled: Enabled = {
    poe1: () => poe1On && (ctx.leagueOf?.('poe1') ?? null) !== null,
    poe2: () => section.enabled && ctx.poe2League() !== null,
  };
  const poe2 = poe2SalesOf(ctx, enabled);
  const poe1 =
    store?.ok === true
      ? poe1SalesOf(ctx, { store: store.value.salesWatch, section: section.poe1Enabled, enabled })
      : undefined;
  return { poe2, poe1 };
};

export const salesWatchModule = defineModule({
  name: 'sales-watch',
  optional: true,
  dependsOn: ['jobs', 'bank', 'trade', 'shop-watch'],
  settings: SalesWatchSettingsSchema,
  register: async (ctx) => {
    const { poe1, poe2 } = jobsOf(ctx, ctx.settings);
    await registerSalesRoute(ctx.routes, {
      ...poe2.side,
      ...(poe1 === undefined ? {} : { poe1: poe1.side }),
    });
    ctx.hub.screen({
      id: 'sales',
      section: 'sell',
      title: 'Sales',
      games: ['poe1', 'poe2'],
      noData: {},
    });
    const jobs = poe1 === undefined ? [poe2.job] : [poe2.job, poe1.job];
    return {
      // S10 R14: the daemon's close waits for the jobs' stops.
      stop: async () => {
        await Promise.all(jobs.map(async (job) => job.stop()));
      },
      provides: {
        salesWatch: poe2.peer,
        salesWatchFor: (game: Game) => (game === 'poe1' ? poe1?.peer : poe2.peer),
      },
    };
  },
});
