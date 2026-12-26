// The stash module (S15d R1, S29 R6): the PoE1 Wealth screens Stash and Snapshots, the stash-watch-poe1
// job over the PoE1 store and client, the stash-prune-poe1 job (S29 R16), and the /stash routes.
import type { LeagueId, Result } from '@exile-workbench/contracts';
import type { StashStore } from '@exile-workbench/store';
import type { M2Job } from '@exile-workbench/workers';
import { defineModule, type BaseContext } from '../../define-module.ts';
import { jobLogOf } from '../../job-log.ts';
import { poe1WorkerPass } from '../../poe1-run-parts.ts';
import { stashJobSpec } from './job.ts';
import { pruneJobSpec, pruneTick } from './prune.ts';
import { registerStashRoutes } from './routes.ts';
import { StashSettingsSchema } from './settings.ts';
import { stashTick } from './tick.ts';

type Ctx = Omit<BaseContext, 'settings'> & {
  readonly settings: { readonly poe1Enabled: boolean; readonly onlyWhilePoe1Runs: boolean };
};

const stashOf = (ctx: Ctx): Result<StashStore, 'unavailable'> => {
  const opened = ctx.storeFor?.('poe1');
  const stash = opened?.ok === true ? opened.value.stash : undefined;
  return stash === undefined ? { ok: false, error: 'unavailable' } : { ok: true, value: stash };
};

const leagueOf = (ctx: Ctx) => (): LeagueId | null => ctx.leagueOf?.('poe1') ?? null;

/** R10, D-S29-7: a walk a crash left open is closed `interrupted`, never resumed, before the job can walk again. */
const closeInterrupted = async (ctx: Ctx, store: StashStore): Promise<void> => {
  const closed = await store.closeInterrupted(ctx.clock.nowMs());
  if (!closed.ok) {
    ctx.logger.warn({ event: 'stash-watch.interrupted-unclosed', code: closed.error.code });
  }
};

const jobOf = (ctx: Ctx, store: StashStore): M2Job => {
  const enabled = (): boolean => ctx.settings.poe1Enabled;
  const league = leagueOf(ctx);
  const account = (): string | null => ctx.ownAccounts().find((name) => name !== '') ?? null;
  const tick = stashTick({
    store,
    stashTabs: () => ctx.peers.tradeFor?.('poe1')?.stashTabs,
    ninja: poe1WorkerPass(ctx),
    enabled,
    onlyWhilePoe1Runs: () => ctx.settings.onlyWhilePoe1Runs,
    league,
    account,
    presence: () => ctx.peers.game(),
    clock: ctx.clock,
    log: jobLogOf(ctx, { game: 'poe1' }),
    publish: ctx.bus.publish,
  });
  return ctx.jobs.define(stashJobSpec({ enabled, league, account, tick }));
};

/** R16: runs whether the watch is on or off. */
const pruneJobOf = (ctx: Ctx, store: StashStore): M2Job =>
  ctx.jobs.define(
    pruneJobSpec(pruneTick({ store, clock: ctx.clock, log: jobLogOf(ctx, { game: 'poe1' }) })),
  );

export const stashModule = defineModule({
  name: 'stash',
  dependsOn: ['jobs'],
  settings: StashSettingsSchema,
  optional: true,
  register: async (ctx) => {
    ctx.hub.screen({
      id: 'stash',
      section: 'wealth',
      title: 'Stash',
      games: ['poe1'],
      noData: {},
    });
    ctx.hub.screen({
      id: 'snapshots',
      section: 'wealth',
      title: 'Snapshots',
      games: ['poe1'],
      noData: {},
    });
    // R15: with no PoE1 store the routes answer 503.
    await registerStashRoutes(ctx.routes, { store: () => stashOf(ctx), league: leagueOf(ctx) });
    const opened = stashOf(ctx);
    if (!opened.ok) {
      return {};
    }
    await closeInterrupted(ctx, opened.value);
    const jobs = [jobOf(ctx, opened.value), pruneJobOf(ctx, opened.value)];
    for (const job of jobs) {
      job.start();
    }
    // S10 R14: the daemon's close waits for each job's stop.
    return {
      stop: async () => {
        await Promise.all(jobs.map(async (job) => job.stop()));
      },
    };
  },
});
