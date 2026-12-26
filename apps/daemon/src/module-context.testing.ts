// Test double (S22 fix round W2): a module context over fakes for the module tests that start one module; every store, job and status member it does not set throws "not used".
import type { Archive } from '@exile-workbench/store';
import { fastify } from 'fastify';
import { pino } from 'pino';
import type { Clock } from './adapters/clock.ts';
import type { BaseContext, DaemonView, Peers } from './define-module.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { testSettingsReader } from './settings-file.testing.ts';

const unused = (): never => {
  throw new Error('not used');
};

/** A clock that never moves: sleeps settle at once, timers never fire. */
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

const unusedArchive = (): Archive => ({
  append: unused,
  appendAnswer: unused,
  appendLine: unused,
  writable: unused,
  read: unused,
});

/** A module store whose archive is the given one: nothing else of it runs in the module under test. */
export const storeWith = (archive: Archive): BaseContext['store'] => ({
  meta: { get: unused, put: unused, putDurable: unused },
  archive,
  ninja: { insertPass: unused, newest: unused, payloadOf: unused },
  pricing: {
    recordAsk: unused,
    cachedAnswer: unused,
    checksByIds: unused,
    recordMarketWatchRun: unused,
  },
  health: unused,
  marketWatch: { queueView: unused, defer: unused, passTail: unused },
  liquidity: { view: unused, progress: unused, learn: unused, consume: unused, rebuild: unused },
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
});

/** The peers every module sees: no game running, no bank. */
export const basePeers = (): Peers => ({
  game: () => ({ running: null, reportedAtMs: null }),
  recordViolation: () => undefined,
  bankStatus: () => null,
});

/** The context of module `name`: silent logger, still clock, no trade transport, no league; `parts` replace any member. */
export const testModuleContext = (name: string, parts: Partial<BaseContext> = {}): BaseContext => ({
  name,
  // pluginTimeout 0 keeps avvio off the real setTimeout (unit layer).
  routes: useZodProvider(fastify({ pluginTimeout: 0 })),
  logger: pino({ level: 'silent' }),
  clock: stillClock,
  store: storeWith(unusedArchive()),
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
  jobs: { define: unused, state: { get: unused, put: unused } },
  status: { fail: unused, off: unused },
  daemon: { view, stop: () => undefined },
  peers: basePeers(),
  ...parts,
});
