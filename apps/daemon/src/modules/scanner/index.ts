// The scanner module: the scanner-poe1 job over the PoE1 store and client, and the peer its vanishes are read through.
import type { Game, LeagueId } from '@exile-workbench/contracts';
import { defineModule } from '../../define-module.ts';
import { jobLogOf } from '../../job-log.ts';
import { scannerJobSpec } from './job.ts';
import { ScannerSettingsSchema } from './settings.ts';
import { scannerTick } from './tick.ts';

export const scannerModule = defineModule({
  name: 'scanner',
  dependsOn: ['jobs'],
  settings: ScannerSettingsSchema,
  optional: true,
  register: async (ctx) => {
    const opened = ctx.storeFor?.('poe1');
    const store = opened?.ok === true ? opened.value.scanner : undefined;
    // The job exactly while the PoE1 store opened at start.
    if (store === undefined) {
      return {};
    }
    const enabled = (): boolean => ctx.settings.poe1Enabled;
    const league = (): LeagueId | null => ctx.leagueOf?.('poe1') ?? null;
    const job = ctx.jobs.define(
      scannerJobSpec({
        enabled,
        league,
        tick: scannerTick({
          store,
          fetch: () => ctx.peers.tradeFor?.('poe1')?.fetch,
          enabled,
          league,
          ownAccounts: ctx.ownAccounts,
          clock: ctx.clock,
          log: jobLogOf(ctx, { game: 'poe1' }),
        }),
      }),
    );
    job.start();
    const peer = { vanishes: store.vanishes };
    return Promise.resolve({
      // The daemon's close waits for the job's stop.
      stop: async () => job.stop(),
      provides: { scannerFor: (game: Game) => (game === 'poe1' ? peer : undefined) },
    });
  },
});
