// @layer module. The bank module (S2 R31, R28, R22, X18): background off by default, the bank turn-off refuses queued background jobs, stop saves before the store closes.
import type { Result } from '@exile-workbench/contracts';
import type { StoreReadError } from '@exile-workbench/store';
import {
  createBank,
  createBankPersistence,
  type Grant,
  type MonotonicClock,
} from '@exile-workbench/trade';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from '../../adapters/clock.ts';
import { defineModule, type DaemonView, type Peers } from '../../define-module.ts';
import { registerModules, type RegistryRow } from '../../modules.ts';
import { bankModule } from './index.ts';
import { BankSettingsSchema } from './settings.ts';
import { createBankStoreAdapter } from './store-adapter.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';

type Event = { readonly what: string; readonly key?: string };

/** A meta that logs each write and the store's close into one event list. */
const recordingMeta = (
  events: Event[],
): {
  get: (key: string) => Result<string | null, StoreReadError>;
  put: (key: string, value: string) => void;
  putDurable: (key: string, value: string) => Promise<void>;
} => ({
  get: () => ({ ok: true, value: null }),
  put: (key) => {
    events.push({ what: 'put', key });
  },
  putDurable: async (key) => {
    events.push({ what: 'putDurable', key });
    await Promise.resolve();
  },
});

const unusedArchive = (): never => {
  throw new Error('archive not used');
};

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

const flush = async (): Promise<void> => {
  for (let tick = 0; tick < 20; tick += 1) {
    await Promise.resolve();
  }
};

describe('bank module', () => {
  it('the settings default for background.enabled is false, the bank setBackgroundEnabled off refuses queued background jobs, and stop saves before the store closes', async () => {
    // The default: an empty section turns background spend off.
    expect(BankSettingsSchema.parse({})).toEqual({ background: { enabled: false } });
    expect(BankSettingsSchema.parse({ background: {} })).toEqual({
      background: { enabled: false },
    });

    // Turning it off: a background job queued behind a spent 2-per-second window is refused background-off.
    const time = { monoMs: 0 };
    const mono: MonotonicClock = { now: () => time.monoMs, setTimer: () => () => undefined };
    const wall = { now: () => 1_800_000_000_000 };
    const log = { info: () => undefined, warn: () => undefined };
    const identities = [{ id: 'own', account: null, exit: 'direct' } as const];
    const store = createBankStoreAdapter(recordingMeta([]), identities);
    const bank = await createBank({
      identities,
      mono,
      wall,
      log,
      persistence: createBankPersistence({ store, mono, wall, log, identities }),
      backgroundEnabled: () => true,
    });
    const signal = new AbortController().signal;
    // An outside answer teaches the fetch family a 2 per 1 s window, both spent. 300 ms later the wait
    // (period plus pad, 1500 ms at the answer) is under the 1500 ms background bound: the job queues.
    bank.observe({
      identity: 'own',
      family: 'fetch',
      spender: 'outside',
      status: 200,
      headers: {
        'X-Rate-Limit-Rules': 'Ip',
        'X-Rate-Limit-Ip': '2:1:60',
        'X-Rate-Limit-Ip-State': '2:1:0',
      },
    });
    time.monoMs = 300;
    const queued: { grant: Grant | null } = { grant: null };
    const waiting = bank
      .acquire({ identity: 'own', family: 'fetch', priority: 'background', origin: 'test' }, signal)
      .then((grant) => {
        queued.grant = grant;
      });
    await flush();
    expect(queued.grant).toBeNull();
    bank.setBackgroundEnabled({ enabled: false });
    await waiting;
    expect(queued.grant).toEqual({
      kind: 'refused',
      reason: 'background-off',
      retryAfterMs: 3_600_000,
    });
    await bank.stop();

    // Stop order: the registry hands the bank's stop to the close stack after the store's closer,
    // and the stack closes in reverse, so the bank's stop save lands before the store closes.
    const events: Event[] = [];
    const app = useZodProvider(fastify());
    // A stand-in status module (a module test imports no other module's values): it keeps the peers.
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
    const rows = modules.map((m): RegistryRow => ({
      name: m.name,
      state: 'starting',
      error: null,
    }));
    const closers: (() => Promise<void>)[] = [
      async () => {
        events.push({ what: 'store closed' });
        await Promise.resolve();
      },
    ];
    const run = await registerModules({
      modules,
      rows,
      contextFor: (name) => ({
        name,
        routes: app,
        logger: pino({ level: 'silent' }),
        clock: stillClock,
        store: {
          meta: recordingMeta(events),
          archive: {
            append: unusedArchive,
            appendAnswer: unusedArchive,
            writable: unusedArchive,
            read: unusedArchive,
          },
          ninja: { insertPass: unusedArchive, newest: unusedArchive, payloadOf: unusedArchive },
          pricing: {
            recordAsk: unusedArchive,
            cachedAnswer: unusedArchive,
            checksByIds: unusedArchive,
            recordMarketWatchRun: unusedArchive,
          },
          health: unusedArchive,
          marketWatch: { queueView: unusedArchive, defer: unusedArchive, passTail: unusedArchive },
          liquidity: {
            view: unusedArchive,
            progress: unusedArchive,
            learn: unusedArchive,
            consume: unusedArchive,
            rebuild: unusedArchive,
          },
          reads: { run: unusedArchive },
          jobs: {
            insertRun: unusedArchive,
            newestRuns: unusedArchive,
            newestChanged: unusedArchive,
            runsPage: unusedArchive,
            getState: unusedArchive,
            putState: unusedArchive,
          },
          shopWatch: {
            recordPoll: unusedArchive,
            newestPolls: unusedArchive,
            listings: unusedArchive,
            newestAsks: unusedArchive,
            judgeInputs: unusedArchive,
          },
          salesWatch: {
            record: unusedArchive,
            newestStamps: unusedArchive,
            salesPage: unusedArchive,
          },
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
      onStop: (_name, stop) => {
        closers.push(stop);
      },
    });
    expect(run).toEqual({ ok: true, value: undefined });
    expect(rows.map((r) => r.state)).toEqual(['ready', 'ready']);
    // R28: no guard is left to read, the member keeps its one value.
    expect(seen.peers?.bankStatus()?.guard).toEqual({ verdict: 'not-running', atMs: null });
    // S2 R35: the peers are the decorated bank: a 401 closes its key until the session is saved again.
    const click = { identity: 'own', family: 'search', priority: 'click', origin: 'test' } as const;
    expect(await seen.peers?.bankAcquire?.(click, signal)).toEqual({ kind: 'granted' });
    seen.peers?.bankObserve?.({ ...click, spender: 'own', status: 401, headers: {} });
    expect(await seen.peers?.bankAcquire?.(click, signal)).toMatchObject({
      reason: 'identity-refused',
    });
    expect(seen.peers?.bankCredentialChanged).toBeTypeOf('function');
    // S48 R44: the same bank hears that a person restored access to that key.
    expect(seen.peers?.bankStatus()?.stops?.refused).toEqual([
      { family: 'search', origin: 'test' },
    ]);
    seen.peers?.bankAccessRestored?.(click);
    expect(seen.peers?.bankStatus()).not.toHaveProperty('stops');
    // The grant's pass saves the incidents row now, so the stop below has only the snapshot left to save.
    expect(events.splice(0)).toContainEqual({ what: 'put', key: 'bank_incidents:own' });
    // The module read its empty section: a background grant through its route is refused background-off.
    const background = await app.inject({
      method: 'POST',
      url: '/bank/grant',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ family: 'search', priority: 'background' }),
    });
    expect(background.statusCode).toBe(200);
    expect(background.body).toBe(JSON.stringify({ granted: false, waitMs: 3_600_000 }));
    for (const close of closers.toReversed()) {
      await close();
    }
    expect(events).toEqual([
      { what: 'putDurable', key: 'bank_snapshot:own' },
      { what: 'store closed' },
    ]);
    await app.close();
  });
});
