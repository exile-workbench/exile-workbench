// Test kit of the status tests: the M1 Status fixture, a still clock and the skeleton context over a route app (S1, S17).
// Test code only: nothing in the module imports it.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, StatusSchema, type Status } from '@exile-workbench/contracts';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { z } from 'zod';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext, DaemonView } from '../../define-module.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';

type Checked = { readonly statusCode: number; readonly status: Status };

// R27: the route test's response check. A member the strict schema lacks fails the test, named.
export const getStatus = async (app: FastifyInstance): Promise<Checked> => {
  const answer = await app.inject({ method: 'GET', url: '/status' });
  const parsed = parseJson(answer.body, StatusSchema, 'Status');
  if (!parsed.ok) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `GET /status fails Status at "${issue?.path.join('.') ?? ''}": ${issue?.message ?? 'no issue'}`,
    );
  }
  return { statusCode: answer.statusCode, status: parsed.value };
};

export const m1 = (): Status => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/status/m1.json'),
    z.object({ status: StatusSchema }),
    'Status fixture',
  );
  if (!parsed.ok) {
    throw new Error('the m1 status fixture does not parse');
  }
  return parsed.value.status;
};

export const storePart = (status: Status): NonNullable<Status['store']> => {
  if (status.store === null) {
    throw new Error('the m1 status fixture has no store part');
  }
  return status.store;
};

export const fakeClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

export const NO_GAME = { running: null, reportedAtMs: null } as const;

export const unused = (): never => {
  throw new Error('not used');
};

export const contextOver = (app: FastifyInstance, view: () => DaemonView): BaseContext => ({
  name: 'status',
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
  jobs: { define: unused, state: { get: unused, put: unused } },
  status: { fail: () => undefined, off: () => undefined },
  daemon: { view, stop: () => undefined },
  peers: { game: () => NO_GAME, recordViolation: () => undefined, bankStatus: () => null },
});
