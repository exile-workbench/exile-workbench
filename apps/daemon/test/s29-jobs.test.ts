// @layer module. S29 R1, R6, AC1: the two PoE1 jobs in the run's one registry, with both stores open and with PoE1's not.
import { LeagueIdSchema, type Game } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { InProcessSpec, JobSpec } from '@exile-workbench/workers';
import { fastify, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule, type BaseContext, type Peers } from '../src/define-module.ts';
import { useZodProvider } from '../src/http/zod-provider.ts';
import { migrationFolders } from '../src/migration-folders.ts';
import { testModuleContext } from '../src/module-context.testing.ts';
import { registerModules, type RegistryRow } from '../src/modules.ts';
import { jobsModule } from '../src/modules/jobs/index.ts';
import { scannerModule } from '../src/modules/scanner/index.ts';
import { stashModule } from '../src/modules/stash/index.ts';
import { settleStore } from '../src/store-drive.testing.ts';

const leagueOf = () => LeagueIdSchema.parse('Mercenaries');

const presence = () =>
  defineModule({
    name: 'presence',
    dependsOn: [],
    settings: z.strictObject({}),
    optional: false,
    register: async () => Promise.resolve({}),
  });

/** The jobs module, every spec defined in its registry kept. */
const jobsInto = (specs: JobSpec[]) =>
  defineModule({
    name: 'jobs',
    dependsOn: ['presence'],
    settings: z.strictObject({}),
    optional: false,
    register: async (ctx) => {
      const started = await jobsModule.start(ctx, {});
      const registry = started.jobs;
      return registry === undefined
        ? started
        : {
            ...started,
            jobs: {
              ...registry,
              define: (module, spec) => {
                specs.push(spec);
                return registry.define(module, spec);
              },
            },
          };
    },
  });

/** Registers the two modules over the pair's stores as the daemon's run does, the sections as a fresh settings.json gives. */
const run = async (o: {
  readonly stores: Readonly<Record<Game, TestStore>>;
  readonly storeFor: NonNullable<BaseContext['storeFor']>;
  readonly app: FastifyInstance;
}) => {
  const specs: JobSpec[] = [];
  const seen: { peers: Peers | null } = { peers: null };
  const modules = [presence(), jobsInto(specs), scannerModule, stashModule];
  const rows = modules.map((m): RegistryRow => ({ name: m.name, state: 'starting', error: null }));
  const step = await registerModules({
    modules,
    rows,
    contextFor: (name) =>
      testModuleContext(name, {
        routes: o.app,
        store: o.stores.poe2.store,
        storeFor: o.storeFor,
        leagueOf,
        ownAccounts: () => ['Seller1#0001'],
      }),
    settingsFor: () => ({}),
    onStop: () => undefined,
    onRegistered: (peers) => {
      seen.peers = peers;
    },
  });
  return { step, rows, specs, peers: seen.peers };
};

const VALUES_R1 = {
  name: 'scanner-poe1',
  game: 'poe1',
  intervalMs: 600_000,
  ceilingMs: 600_000,
  jitter: 0.1,
  standDownMs: 600_000,
  degradedAfterMs: 1_800_000,
  presence: { policy: 'pause-while-other-game', unknown: 'run' },
} as const satisfies Partial<InProcessSpec>;

const VALUES_R6 = {
  ...VALUES_R1,
  name: 'stash-watch-poe1',
  ceilingMs: 3_600_000,
  degradedAfterMs: 10_800_000,
} as const satisfies Partial<InProcessSpec>;

const VALUES_R16 = {
  ...VALUES_R1,
  name: 'stash-prune-poe1',
  intervalMs: 3_600_000,
  ceilingMs: 3_600_000,
  standDownMs: 3_600_000,
  degradedAfterMs: 86_400_000,
} as const satisfies Partial<InProcessSpec>;

describe('S29 jobs registry', () => {
  const opened: TestStore[] = [];
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  const storesOf = () => {
    const stores = {
      poe1: createTestStore({ folders: migrationFolders() }),
      poe2: createTestStore({ folders: migrationFolders() }),
    };
    opened.push(stores.poe1, stores.poe2);
    const app = useZodProvider(fastify());
    apps.push(app);
    return { stores, app };
  };

  it("with both stores open the registry holds scanner-poe1 and stash-watch-poe1 with R1's and R6's values both disabled on a fresh settings.json, and with storeFor poe1 Err neither", async () => {
    const both = storesOf();
    const { stash } = both.stores.poe1.store;
    const { mono } = both.stores.poe1;
    const poe1 = {
      ...both.stores.poe1.store,
      stash: {
        ...stash,
        closeInterrupted: async (nowMs: number) => settleStore(mono, stash.closeInterrupted(nowMs)),
      },
    };
    const open = await run({
      ...both,
      storeFor: (game) => ({
        ok: true,
        value: game === 'poe1' ? poe1 : both.stores.poe2.store,
      }),
    });
    expect(open.step).toEqual({ ok: true, value: undefined });
    expect(open.rows.map((row) => row.state)).toEqual(['ready', 'ready', 'ready', 'ready']);
    expect(open.specs).toMatchObject([VALUES_R1, VALUES_R6, VALUES_R16]);
    expect(open.peers?.workers?.()).toMatchObject([
      { name: 'scanner-poe1', game: 'poe1', kind: 'in-process', enabled: false },
      { name: 'stash-watch-poe1', game: 'poe1', kind: 'in-process', enabled: false },
      { name: 'stash-prune-poe1', game: 'poe1', kind: 'in-process', enabled: true },
    ]);
    expect(open.peers?.scannerFor?.('poe1')).toBeDefined();

    const err = await run({
      ...storesOf(),
      storeFor: (game) =>
        game === 'poe1'
          ? { ok: false, error: { code: 'store.unavailable', game } }
          : { ok: true, value: both.stores.poe2.store },
    });
    expect(err.rows.map((row) => row.state)).toEqual(['ready', 'ready', 'ready', 'ready']);
    expect(err.specs).toEqual([]);
    expect(err.peers?.workers?.()).toEqual([]);
    expect(err.peers?.scannerFor).toBeUndefined();
  });
});
