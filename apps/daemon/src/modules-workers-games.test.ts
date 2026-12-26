// @layer module. S28 R3, R4, R5, R7, R8, AC3: the registry holds each worker's PoE2 job always and its PoE1 job exactly while
// storeFor('poe1') is Ok, the PoE1 ones off on an empty settings.json, and /status lists each with its game.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { JobSpec } from '@exile-workbench/workers';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule, type DaemonModule } from './define-module.ts';
import { migrationFolders } from './migration-folders.ts';
import { testModuleContext } from './module-context.testing.ts';
import { getStatus } from './modules-backup.testing.ts';
import { registerModules, type RegistryRow } from './modules.ts';
import { jobsDefinition } from './modules/jobs/index.ts';
import { marketWatchModule } from './modules/market-watch/index.ts';
import { presenceModule } from './modules/presence/index.ts';
import { salesWatchModule } from './modules/sales-watch/index.ts';
import { shopWatchModule } from './modules/shop-watch/index.ts';
import { statusModule } from './modules/status/index.ts';

const NOW_MS = 1_800_000_000_000;

/** What the workers' dependsOn name, absent of any peer: no bank, no trade client, no rates. */
const emptyModule = (name: string): DaemonModule =>
  defineModule({
    name,
    optional: false,
    dependsOn: [],
    settings: z.strictObject({}),
    register: async () => Promise.resolve({}),
  });

/** The jobs module with a spawn that must not run, each defined spec kept. */
const jobsInto = (specs: JobSpec[]): DaemonModule => {
  const jobs = defineModule(
    jobsDefinition({
      spawn: () => {
        throw new Error('no child in this test');
      },
    }),
  );
  return {
    ...jobs,
    start: async (ctx, raw) => {
      const started = await jobs.start(ctx, raw);
      const registry = started.jobs;
      if (registry === undefined) {
        throw new Error('the jobs module handed no registry');
      }
      const define: typeof registry.define = (owner, spec) => {
        specs.push(spec);
        return registry.define(owner, spec);
      };
      return { ...started, jobs: { ...registry, define } };
    },
  };
};

const IN_PROCESS = { kind: 'in-process', jitter: 0.1 } as const;
const POE2 = { game: 'poe2', presence: { policy: 'ignore', unknown: 'run' } } as const;
const POE1 = {
  game: 'poe1',
  presence: { policy: 'pause-while-other-game', unknown: 'run' },
} as const;
const SHOP_POE2 = {
  name: 'shop-watch-poe2',
  ...IN_PROCESS,
  ...POE2,
  intervalMs: 3_600_000,
  ceilingMs: 10_800_000,
  standDownMs: 3_600_000,
  degradedAfterMs: 32_400_000,
} as const;
const MARKET_POE2 = {
  name: 'market-watch-poe2',
  ...IN_PROCESS,
  ...POE2,
  intervalMs: 1_800_000,
  ceilingMs: 21_600_000,
  standDownMs: 1_800_000,
  degradedAfterMs: 64_800_000,
} as const;
const SALES_POE2 = {
  name: 'sales-watch-poe2',
  ...IN_PROCESS,
  ...POE2,
  intervalMs: 1_800_000,
  ceilingMs: 7_200_000,
  standDownMs: 3_600_000,
  degradedAfterMs: 21_600_000,
} as const;

/** A spec's values, its functions left out. */
const valuesOf = (spec: JobSpec): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(spec).filter(([, value]) => typeof value !== 'function'));

describe('PoE1 workers in the registry', () => {
  const opened: TestStore[] = [];
  const stops: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const stop of stops.splice(0).toReversed()) {
      await stop();
    }
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  /** The workers' modules through the registry run: no settings section, an account and both leagues set. */
  const startWorkers = async (poe1: 'open' | 'failed') => {
    const stores = {
      poe1: createTestStore({ folders: migrationFolders(), now: NOW_MS }),
      poe2: createTestStore({ folders: migrationFolders(), now: NOW_MS }),
    };
    opened.push(stores.poe1, stores.poe2);
    const specs: JobSpec[] = [];
    const modules: readonly DaemonModule[] = [
      presenceModule,
      statusModule,
      jobsInto(specs),
      ...['bank', 'trade', 'ninja'].map((name) => emptyModule(name)),
      shopWatchModule,
      marketWatchModule,
      salesWatchModule,
    ];
    const rows = modules.map((m): RegistryRow => ({
      name: m.name,
      state: 'starting',
      error: null,
    }));
    const leagues = {
      poe1: LeagueIdSchema.parse('Mercenaries'),
      poe2: LeagueIdSchema.parse('Dawn'),
    };
    const bare = testModuleContext('shared');
    const shared = testModuleContext('shared', {
      store: stores.poe2.store,
      storeFor: (game) =>
        game === 'poe2' || poe1 === 'open'
          ? { ok: true, value: stores[game].store }
          : { ok: false, error: { code: 'store.unavailable', game } },
      leagueOf: (game) => leagues[game],
      poe2League: () => leagues.poe2,
      ownAccounts: () => ['Seller1#0001'],
      trade: bare.trade,
      daemon: { ...bare.daemon, view: () => ({ ...bare.daemon.view(), modules: rows }) },
    });
    const run = await registerModules({
      modules,
      rows,
      contextFor: (name) => ({ ...shared, name }),
      settingsFor: () => ({}),
      onStop: (_name, stop) => {
        stops.push(stop);
      },
    });
    expect(run).toEqual({ ok: true, value: undefined });
    expect(rows.filter((row) => row.state !== 'ready')).toEqual([]);
    await shared.routes.ready();
    stops.push(async () => shared.routes.close());
    const { workers } = await getStatus(shared.routes);
    return { specs, workers };
  };

  it("with both stores open the registry holds the three poe2 jobs with today's specs and the three poe1 jobs with game poe1, presence pause-while-other-game unknown run, all three disabled on a fresh settings.json, and with storeFor poe1 Err the three poe2 jobs only", async () => {
    const both = await startWorkers('open');
    expect(both.specs.map((spec) => valuesOf(spec))).toEqual([
      SHOP_POE2,
      { ...SHOP_POE2, ...POE1, name: 'shop-watch-poe1' },
      MARKET_POE2,
      { ...MARKET_POE2, ...POE1, name: 'market-watch-poe1' },
      SALES_POE2,
      { ...SALES_POE2, ...POE1, name: 'sales-watch-poe1' },
    ]);
    expect(both.workers.map((row) => [row.name, row.game, row.kind, row.enabled])).toEqual([
      ['shop-watch-poe2', 'poe2', 'in-process', false],
      ['shop-watch-poe1', 'poe1', 'in-process', false],
      ['market-watch-poe2', 'poe2', 'in-process', false],
      ['market-watch-poe1', 'poe1', 'in-process', false],
      ['sales-watch-poe2', 'poe2', 'in-process', false],
      ['sales-watch-poe1', 'poe1', 'in-process', false],
    ]);

    const alone = await startWorkers('failed');
    expect(alone.specs.map((spec) => valuesOf(spec))).toEqual([SHOP_POE2, MARKET_POE2, SALES_POE2]);
    expect(alone.workers.map((row) => row.name)).toEqual([
      'shop-watch-poe2',
      'market-watch-poe2',
      'sales-watch-poe2',
    ]);
  });
});
