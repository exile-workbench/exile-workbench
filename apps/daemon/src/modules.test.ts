// @layer module. The registry run (S7 R7): a peer key one module already provided refuses the start, naming the module and the key, and a job registry only `jobs` may hand back (S10 R3).
import type { JobRegistry } from '@exile-workbench/workers';
import { fastify, type FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from './adapters/clock.ts';
import { defineModule, type DaemonModule, type DaemonView } from './define-module.ts';
import { registerModules, type ModuleRun, type RegistryRow } from './modules.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { testSettingsReader } from './settings-file.testing.ts';

const fakeClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

const unused = (): never => {
  throw new Error('not used');
};

const gameProvider = (name: string): DaemonModule =>
  defineModule({
    name,
    dependsOn: [],
    settings: z.strictObject({}),
    optional: false,
    register: async () =>
      Promise.resolve({ provides: { game: () => ({ running: true, reportedAtMs: 1 }) } }),
  });

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'abc1234',
  port: 17_910,
  uptimeMs: 0,
  ready: false,
  store: null,
  modules: [],
});

const contextFor =
  (app: FastifyInstance): ModuleRun['contextFor'] =>
  (name) => ({
    name,
    routes: app,
    logger: pino({ level: 'silent' }),
    clock: fakeClock,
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
  });

const REGISTRY = {
  define: unused,
  stateFor: unused,
  rows: () => [],
  find: () => null,
  stopAll: async () => Promise.resolve(),
} as const satisfies JobRegistry;

// A module handing back a registry: `jobs` itself or an impostor under another name. Its stop records its name.
const registryOwner = (o: {
  readonly name: string;
  readonly optional: boolean;
  readonly stopped: string[];
}): DaemonModule =>
  defineModule({
    name: o.name,
    dependsOn: [],
    settings: z.strictObject({}),
    optional: o.optional,
    register: async () =>
      Promise.resolve({
        jobs: REGISTRY,
        stop: async () => {
          o.stopped.push(o.name);
          return Promise.resolve();
        },
      }),
  });

// The close stack of a run: the stops handed to onStop, run in reverse order as compose.ts does.
const closeStack = () => {
  const stops: (() => Promise<void>)[] = [];
  return {
    onStop: (_name: string, stop: () => Promise<void>): void => {
      stops.push(stop);
    },
    closeAll: async (): Promise<void> => {
      for (const stop of stops.toReversed()) {
        await stop();
      }
    },
  };
};

const rowsOf = (modules: readonly DaemonModule[]): RegistryRow[] =>
  modules.map((m): RegistryRow => ({ name: m.name, state: 'starting', error: null }));

describe('modules', () => {
  it('a module other than jobs handing back a job registry fails its register naming it', async () => {
    const app = useZodProvider(fastify());
    const stopped: string[] = [];
    const required = [
      registryOwner({ name: 'jobs', optional: false, stopped }),
      registryOwner({ name: 'impostor', optional: false, stopped }),
    ];
    const requiredRows = rowsOf(required);
    const requiredStack = closeStack();
    const refused = await registerModules({
      modules: required,
      rows: requiredRows,
      contextFor: contextFor(app),
      settingsFor: () => ({}),
      onStop: requiredStack.onStop,
    });
    expect(refused).toEqual({
      ok: false,
      error: {
        reason: 'module-start',
        detail: 'impostor: impostor hands back a job registry, only the jobs module owns one',
      },
    });
    expect(requiredRows).toEqual([
      { name: 'jobs', state: 'ready', error: null },
      {
        name: 'impostor',
        state: 'failed',
        error: 'impostor hands back a job registry, only the jobs module owns one',
      },
    ]);
    // The refused module started: the close stack still stops it, then jobs.
    await requiredStack.closeAll();
    expect(stopped).toEqual(['impostor', 'jobs']);

    // An optional impostor is failed and the start goes on (S7 R7), its stop still on the stack.
    stopped.splice(0);
    const optional = [
      registryOwner({ name: 'jobs', optional: false, stopped }),
      registryOwner({ name: 'impostor', optional: true, stopped }),
    ];
    const optionalRows = rowsOf(optional);
    const optionalStack = closeStack();
    const run = await registerModules({
      modules: optional,
      rows: optionalRows,
      contextFor: contextFor(app),
      settingsFor: () => ({}),
      onStop: optionalStack.onStop,
    });
    expect(run).toEqual({ ok: true, value: undefined });
    expect(optionalRows[1]).toMatchObject({ name: 'impostor', state: 'failed' });
    await optionalStack.closeAll();
    expect(stopped).toEqual(['impostor', 'jobs']);
    await app.close();
  });
});

describe('registerModules', () => {
  it('refuses a peer key a second module provides again', async () => {
    const app = useZodProvider(fastify());
    const modules = [gameProvider('presence'), gameProvider('impostor')];
    const rows = modules.map((m): RegistryRow => ({
      name: m.name,
      state: 'starting',
      error: null,
    }));

    const run = await registerModules({
      modules,
      rows,
      contextFor: contextFor(app),
      settingsFor: () => ({}),
      onStop: () => undefined,
    });

    expect(run).toEqual({
      ok: false,
      error: { reason: 'module-start', detail: 'impostor provides game, already provided' },
    });
    expect(rows[1]).toEqual({
      name: 'impostor',
      state: 'failed',
      error: 'provides game, already provided',
    });
    await app.close();
  });
});
