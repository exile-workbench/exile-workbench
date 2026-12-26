// @layer module. S12c R13, R22 / AC16, AC23: the bank's default identity takes the first own account at start, a null
// account refuses history no-account, and history grants stay outside the background search ceiling.
import type { Result } from '@exile-workbench/contracts';
import type { StoreReadError } from '@exile-workbench/store';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from '../../adapters/clock.ts';
import { defineModule, type DaemonView, type Peers } from '../../define-module.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { registerModules, type RegistryRow } from '../../modules.ts';
import { bankModule } from './index.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';

const unused = (): never => {
  throw new Error('not used');
};

const meta = {
  get: (): Result<string | null, StoreReadError> => ({ ok: true, value: null }),
  put: () => undefined,
  putDurable: async () => Promise.resolve(),
} as const;

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 0,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [],
});

type Booted = {
  readonly peers: Peers;
  readonly time: { monoMs: number };
};

const boot = async (ownAccounts: readonly string[]): Promise<Booted> => {
  const time = { monoMs: 0 };
  const clock: Clock = {
    nowMs: () => 1_800_000_000_000 + time.monoMs,
    monoMs: () => time.monoMs,
    sleep: async () => Promise.resolve(),
    setTimer: () => () => undefined,
    random: () => 0,
    runId: () => '0'.repeat(32),
  };
  const seen: { peers: Peers | null } = { peers: null };
  const status = defineModule({
    name: 'status',
    dependsOn: [],
    settings: z.strictObject({}),
    optional: false,
    register: async (ctx) => {
      seen.peers = ctx.peers;
      return Promise.resolve({});
    },
  });
  const modules = [status, bankModule];
  const rows = modules.map((m): RegistryRow => ({ name: m.name, state: 'starting', error: null }));
  const app = useZodProvider(fastify());
  const run = await registerModules({
    modules,
    rows,
    contextFor: (name) => ({
      name,
      routes: app,
      logger: pino({ level: 'silent' }),
      clock,
      store: {
        meta,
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
      ownAccounts: () => ownAccounts,
      dataDir: 'ew-test-data',
      binDir: 'ew-test-bin',
      settingsFile: testSettingsReader(),
      daemon: { view, stop: () => undefined },
      ...testHubParts(),
    }),
    settingsFor: (name) => (name === 'bank' ? { background: { enabled: true } } : {}),
    onStop: () => undefined,
  });
  expect(run).toEqual({ ok: true, value: undefined });
  if (seen.peers === null) {
    throw new Error('the status stand-in saw no peers');
  }
  return { peers: seen.peers, time };
};

const history = {
  identity: 'own',
  family: 'history',
  priority: 'background',
  origin: 'sales-watch-poe2',
} as const;

describe('bank own account', () => {
  it('with ownAccounts empty a history acquire is refused no-account with retryAfterMs 3600000, and with an empty name, a, b it is granted: the default identity has an account', async () => {
    const none = await boot([]);
    const refused = await none.peers.bankAcquire?.(history, new AbortController().signal);
    expect(refused).toMatchObject({
      kind: 'refused',
      reason: 'no-account',
      retryAfterMs: 3_600_000,
    });

    const named = await boot(['', 'a', 'b']);
    const granted = await named.peers.bankAcquire?.(history, new AbortController().signal);
    expect(granted).toEqual({ kind: 'granted' });
  });

  it('9 history grants in one hour leave the identity background search ceiling at 0 used', async () => {
    const b = await boot(['a', 'b']);
    for (let n = 0; n < 9; n += 1) {
      b.time.monoMs = n * 6000;
      expect(await b.peers.bankAcquire?.(history, new AbortController().signal)).toEqual({
        kind: 'granted',
      });
    }
    expect(b.peers.bankStatus()?.backgroundSearches.used).toBe(0);
    // Positive control: one background search does count.
    b.time.monoMs = 60_000;
    await b.peers.bankAcquire?.({ ...history, family: 'search' }, new AbortController().signal);
    expect(b.peers.bankStatus()?.backgroundSearches.used).toBe(1);
  });
});
