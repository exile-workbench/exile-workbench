// @layer module. S3 review C1, W1: registerModules forwards each optional peer to modules started before and after its provider, and a module can mark itself off.
import type { Result } from '@exile-workbench/contracts';
import type { StoreReadError } from '@exile-workbench/store';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from './adapters/clock.ts';
import { defineModule, type DaemonView, type Peers } from './define-module.ts';
import { registerModules, type RegistryRow } from './modules.ts';
import { bankModule } from './modules/bank/index.ts';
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

/** A module that keeps the peers it was handed, optionally providing a trade status part. */
const keeper = (
  name: string,
  dependsOn: readonly string[],
  provideTrade: { readonly on: boolean },
) => {
  const seen: { peers: Peers | null } = { peers: null };
  const module = defineModule({
    name,
    dependsOn,
    settings: z.strictObject({}),
    optional: true,
    register: async (ctx) => {
      seen.peers = ctx.peers;
      return Promise.resolve(
        provideTrade.on
          ? {
              provides: {
                tradeStatus: () => ({ session: true, archiveDegraded: false }),
              },
            }
          : {},
      );
    },
  });
  return { module, seen };
};

const run = async (modules: Parameters<typeof registerModules>[0]['modules']) => {
  const rows = modules.map((m): RegistryRow => ({ name: m.name, state: 'starting', error: null }));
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
        meta: {
          get: (): Result<string | null, StoreReadError> => ({ ok: true, value: null }),
          put: () => undefined,
          putDurable: async () => Promise.resolve(),
        },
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
  return { result, rows, app };
};

describe('module peers', () => {
  it('the bank peers reach a module started after the bank and the trade status reaches a module started before its provider', async () => {
    const status = keeper('status', [], { on: false });
    const later = keeper('consumer', ['bank'], { on: false });
    const provider = keeper('trade', ['bank'], { on: true });
    const { result, app } = await run([status.module, bankModule, later.module, provider.module]);
    expect(result).toEqual({ ok: true, value: undefined });

    const signal = new AbortController().signal;
    const request = {
      identity: 'own',
      family: 'search',
      priority: 'click',
      origin: 'test',
    } as const;
    expect(await later.seen.peers?.bankAcquire?.(request, signal)).toEqual({ kind: 'granted' });
    const observed = later.seen.peers?.bankObserve?.({
      identity: 'own',
      family: 'search',
      spender: 'own',
      origin: 'test',
      priority: 'click',
      status: 200,
      headers: {},
    });
    expect(typeof observed?.observed).toBe('boolean');
    // The status module registered before the bank and the trade stand-in: it still sees both.
    // A second click acquire would wait on the bank's pacing timer (the still clock never fires it).
    expect(typeof status.seen.peers?.bankAcquire).toBe('function');
    expect(typeof status.seen.peers?.bankObserve).toBe('function');
    expect(status.seen.peers?.tradeStatus?.()).toEqual({
      session: true,
      archiveDegraded: false,
    });
    expect(status.seen.peers?.trade2).toBeUndefined();
    await app.close();
  });

  it('the trade rate-header tap reaches a module that registered before its provider', async () => {
    const proxy = keeper('trade-proxy', [], { on: false });
    const tap = defineModule({
      name: 'trade',
      dependsOn: [],
      settings: z.strictObject({}),
      optional: true,
      register: async () =>
        Promise.resolve({
          provides: { tradeRateHeaders: () => ({ 'x-rate-limit-rules': 'Account' }) },
        }),
    });
    const { result, app } = await run([proxy.module, tap]);
    expect(result).toEqual({ ok: true, value: undefined });
    expect(proxy.seen.peers?.tradeRateHeaders?.('fetch')).toEqual({
      'x-rate-limit-rules': 'Account',
    });
    await app.close();
  });

  it('the agent doors reach a module registered after the agent module and are absent with no agent module', async () => {
    const later = keeper('pob', [], { on: false });
    const agent = defineModule({
      name: 'agent',
      dependsOn: [],
      settings: z.strictObject({}),
      optional: true,
      register: async () =>
        Promise.resolve({
          provides: {
            agentDoors: {
              search: unused,
              price: unused,
              rates: async () =>
                Promise.resolve({ ok: false, failure: { kind: 'no-league', game: 'poe1' } }),
              ninja: unused,
              itemFilters: unused,
              character: unused,
              characters: unused,
              buildSite: unused,
              ladder: unused,
            },
          },
        }),
    });
    const { result, app } = await run([agent, later.module]);
    expect(result).toEqual({ ok: true, value: undefined });
    expect(await later.seen.peers?.agentDoors?.rates({}, new AbortController().signal)).toEqual({
      ok: false,
      failure: { kind: 'no-league', game: 'poe1' },
    });
    await app.close();
    const alone = keeper('pob', [], { on: false });
    const without = await run([alone.module]);
    expect(alone.seen.peers?.agentDoors).toBeUndefined();
    await without.app.close();
  });

  it('a module that calls off shows as off with its reason, and a failing one still shows as failed', async () => {
    const quiet = defineModule({
      name: 'quiet',
      dependsOn: [],
      settings: z.strictObject({}),
      optional: true,
      register: async (ctx) => {
        ctx.status.off('no contact in settings.json');
        return Promise.resolve({});
      },
    });
    const broken = defineModule({
      name: 'broken',
      dependsOn: [],
      settings: z.strictObject({}),
      optional: true,
      register: async (ctx) => {
        ctx.status.fail(new Error('archive gone'));
        return Promise.resolve({});
      },
    });
    const ok = keeper('ok', [], { on: false });
    const { result, rows, app } = await run([quiet, broken, ok.module]);
    expect(result).toEqual({ ok: true, value: undefined });
    expect(rows).toEqual([
      { name: 'quiet', state: 'off', error: 'no contact in settings.json' },
      { name: 'broken', state: 'failed', error: 'archive gone' },
      { name: 'ok', state: 'ready', error: null },
    ]);
    await app.close();
  });
});
