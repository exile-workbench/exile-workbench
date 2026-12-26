// @layer module. S3 Task 17, review part C: the registry's status, bank and trade modules start through registerModules and the trade module's leagues read at start goes through the real bank.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, type Result } from '@exile-workbench/contracts';
import type { StoreReadError } from '@exile-workbench/store';
import type { SessionStore, TradeTransport, TransportRequest } from '@exile-workbench/trade';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from './adapters/clock.ts';
import type { DaemonView } from './define-module.ts';
import { MODULES, registerModules, type RegistryRow } from './modules.ts';
import { bankModule } from './modules/bank/index.ts';
import { presenceModule } from './modules/presence/index.ts';
import { statusModule } from './modules/status/index.ts';
import { tradeModule } from './modules/trade/index.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { testSettingsReader } from './settings-file.testing.ts';

const CONTACT = 'user@example.com';

const stillClock = {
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

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 0,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [],
});

const TapeSchema = z.object({
  status: z.int(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
});

// The recorded leagues answer (probe 34 r1.json) as the own transport's response.
const leaguesTransport = (sent: TransportRequest[]): TradeTransport => ({
  identity: { id: 'own', account: null, exit: 'direct' },
  send: async (req) => {
    sent.push(req);
    const tape = parseJson(
      readFixture('packages/contracts/fixtures/trade2/r1.json'),
      TapeSchema,
      'r1.json',
    );
    if (!tape.ok) {
      throw new Error('r1.json does not parse');
    }
    return Promise.resolve({
      ok: true,
      value: {
        status: tape.value.status,
        headers: tape.value.headers,
        body: new TextEncoder().encode(tape.value.body),
      },
    });
  },
});

const session = (): SessionStore => ({
  save: async () => Promise.resolve({ ok: true, value: undefined }),
  source: async () => Promise.resolve({ ok: true, value: 'fixture-session-value-0123456789' }),
});

const flush = async (): Promise<void> => {
  for (let tick = 0; tick < 200; tick += 1) {
    await Promise.resolve();
  }
};

describe('registered modules', () => {
  it('the registry lists trade after bank, and presence, status, bank and trade start through registerModules with the leagues read at start granted by the real bank and archived once', async () => {
    const names = MODULES.map((m) => m.name);
    expect(names.indexOf('trade')).toBe(names.indexOf('bank') + 1);

    const modules = [presenceModule, statusModule, bankModule, tradeModule];
    const rows = modules.map((m): RegistryRow => ({
      name: m.name,
      state: 'starting',
      error: null,
    }));
    const sent: TransportRequest[] = [];
    const records: string[] = [];
    const stops: (() => Promise<void>)[] = [];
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
          archive: {
            append: async (record) => {
              records.push(record.kind);
              return Promise.resolve({
                ok: true,
                value: { file: 'archive/x.jsonl', offset: 0, length: 1 },
              });
            },
            appendAnswer: unused,
            writable: async () => Promise.resolve(true),
            read: unused,
          },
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
          transports: [leaguesTransport(sent)],
          session: session(),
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
      settingsFor: (name) => (name === 'trade' ? { contact: CONTACT } : {}),
      onStop: (_name, stop) => {
        stops.push(stop);
      },
    });
    await flush();

    expect(result).toEqual({ ok: true, value: undefined });
    expect(rows).toEqual([
      { name: 'presence', state: 'ready', error: null },
      { name: 'status', state: 'ready', error: null },
      { name: 'bank', state: 'ready', error: null },
      { name: 'trade', state: 'ready', error: null },
    ]);
    expect(sent).toEqual([{ method: 'GET', path: '/api/trade2/data/leagues', body: null }]);
    expect(records).toEqual(['leagues']);

    for (const stop of stops.toReversed()) {
      await stop();
    }
    await app.close();
  });
});
