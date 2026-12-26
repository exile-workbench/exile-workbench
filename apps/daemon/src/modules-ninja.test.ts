// @layer unit. S8 Task 21: the ninja and workers peers reach modules started before and after their provider.
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from './adapters/clock.ts';
import { defineModule, type DaemonView, type Peers } from './define-module.ts';
import { registerModules, type RegistryRow } from './modules.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { testSettingsReader } from './settings-file.testing.ts';

const stillClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 0,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [],
});

const unused = (): never => {
  throw new Error('not used');
};

const ninjaPeer = {
  view: unused,
  rateTableOf: unused,
  priceExchange: unused,
  toAgentRates: unused,
  passAgeMs: () => 42,
  uniquesAgeMs: () => null,
} as const satisfies NonNullable<Peers['ninja']>;

const workersPeer = (): ReturnType<NonNullable<Peers['workers']>> => [];

/** A module that keeps the peers it was handed. */
const keeper = (name: string) => {
  const seen: { peers: Peers | null } = { peers: null };
  const module = defineModule({
    name,
    dependsOn: [],
    settings: z.strictObject({}),
    optional: true,
    register: async (ctx) => {
      seen.peers = ctx.peers;
      return Promise.resolve({});
    },
  });
  return { module, seen };
};

const provider = defineModule({
  name: 'ninja',
  dependsOn: [],
  settings: z.strictObject({}),
  optional: true,
  register: async () => Promise.resolve({ provides: { ninja: ninjaPeer, workers: workersPeer } }),
});

describe('ninja peers', () => {
  it('registerModules exposes the ninja and workers peers once a module provides them, and a module started before the provider reads them too', async () => {
    const before = keeper('before');
    const after = keeper('after');
    const modules = [before.module, provider, after.module];
    const rows = modules.map((m): RegistryRow => ({
      name: m.name,
      state: 'starting',
      error: null,
    }));
    const app = useZodProvider(fastify());

    const result = await registerModules({
      modules,
      rows,
      contextFor: (name) => ({
        name,
        routes: app,
        logger: pino({ level: 'silent' }),
        clock: stillClock,
        store: {
          meta: { get: unused, put: unused, putDurable: unused },
          archive: { append: unused, appendAnswer: unused, writable: unused, read: unused },
          ninja: { insertPass: unused, newest: unused, payloadOf: unused },
          pricing: {
            recordAsk: unused,
            cachedAnswer: unused,
            checksByIds: unused,
            recordMarketWatchRun: unused,
          },
          health: unused,
          marketWatch: { queueView: unused, defer: unused, passTail: unused },
          liquidity: {
            view: unused,
            progress: unused,
            learn: unused,
            consume: unused,
            rebuild: unused,
          },
          reads: { run: unused },
          jobs: {
            insertRun: unused,
            newestRuns: unused,
            newestChanged: unused,
            runsPage: unused,
            getState: unused,
            putState: unused,
          },
          shopWatch: {
            recordPoll: unused,
            newestPolls: unused,
            listings: unused,
            newestAsks: unused,
            judgeInputs: unused,
          },
          salesWatch: { record: unused, newestStamps: unused, salesPage: unused },
        },
        trade: {
          transports: [],
          session: null,
          ownError: null,
          ninja: null,
        },
        gameData: { ok: false, error: 'not built' },
        poe2League: () => null,
        ownAccounts: () => [],
        dataDir: 'ew-test-data',
        binDir: 'ew-test-bin',
        ...testHubParts(),
        settingsFile: testSettingsReader(),
        daemon: { view, stop: () => undefined },
      }),
      settingsFor: () => ({}),
      onStop: () => undefined,
    });

    expect(result).toEqual({ ok: true, value: undefined });
    for (const seen of [before.seen, after.seen]) {
      expect(seen.peers?.ninja).toBe(ninjaPeer);
      expect(seen.peers?.ninja?.passAgeMs()).toBe(42);
      expect(seen.peers?.workers).toBe(workersPeer);
    }
  });
});
