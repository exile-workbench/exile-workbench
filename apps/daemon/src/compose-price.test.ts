// @layer module. S6 R14 (Task 30): the composition root's GameData over the data folder, the store parts the price module gets, the ninja job's trade tags and /status config.poe2League and accountName.
import { fileURLToPath } from 'node:url';
import { parseJson, StatusSchema, type Status } from '@exile-workbench/contracts';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import type { Pricing } from '@exile-workbench/store';
import { fastify, type FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Clock } from './adapters/clock.ts';
import { moduleStoreOf } from './compose.ts';
import type { BaseContext, DaemonView } from './define-module.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { tradeTagsOf } from './modules/ninja/index.ts';
import { statusModule } from './modules/status/index.ts';
import { openGameData } from './start/game-data.ts';
import { tradeReadsOf } from './start/trade.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { testSettingsReader } from './settings-file.testing.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../packages/game-data/', import.meta.url));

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
  port: 17_910,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [],
});

const contextOf = (
  app: FastifyInstance,
  reads: Pick<BaseContext, 'poe2League' | 'ownAccounts'>,
): BaseContext => ({
  name: 'status',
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
  ...reads,
  dataDir: 'ew-test-data',
  binDir: 'ew-test-bin',
  ...testHubParts(),
  settingsFile: testSettingsReader(),
  jobs: { define: unused, state: { get: unused, put: unused } },
  status: { fail: () => undefined, off: () => undefined },
  daemon: { view, stop: () => undefined },
  peers: {
    game: () => ({ running: null, reportedAtMs: null }),
    recordViolation: unused,
    bankStatus: () => null,
  },
});

const configOf = async (section: unknown): Promise<Status['config']> => {
  const app = useZodProvider(fastify());
  await statusModule.start(contextOf(app, tradeReadsOf(section)), {});
  const answer = await app.inject({ method: 'GET', url: '/status' });
  await app.close();
  const parsed = parseJson(answer.body, StatusSchema, 'Status');
  if (!parsed.ok) {
    throw new Error(`GET /status fails Status: ${JSON.stringify(parsed.error.issues)}`);
  }
  return parsed.value.config;
};

describe('compose price', () => {
  let bundleUrl: URL | null = null;

  beforeAll(async () => {
    bundleUrl = await ensureEe2CoreBundle();
  }, 120_000);

  it("ctx holds one GameData built over the fs adapter of the data folder, pricing holds recordAsk, cachedAnswer and market-watch's checksByIds and recordMarketWatchRun only, health is the store's, the ninja module gets game-data's tradeTagToRefName, and status config.poe2League equals the trade settings league", async () => {
    if (bundleUrl === null) {
      throw new Error('no EE2 core bundle');
    }
    const lines: string[] = [];
    const log = (line: string): void => {
      lines.push(line);
    };

    // One GameData over the data folder: EE2's core and its data beside the bundle, game-data's own tables under dir.
    const gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, log);
    if (!gameData.ok) {
      throw new Error(`game data did not load: ${gameData.error}`);
    }
    expect(gameData.value.tradeTagToRefName().size).toBeGreaterThan(0);
    expect(gameData.value.tierTable()).not.toBeNull();
    // EE2's own console line of its init reached the log, not stderr.
    expect(lines.some((line) => line.startsWith('Failed to load trade data'))).toBe(true);

    // A failed init is a value, never a throw: the start goes on with `price` failed.
    const failed = await openGameData(
      { dir: GAME_DATA_DIR, bundleUrl: new URL('./no-ee2-core.mjs', bundleUrl) },
      log,
    );
    expect(failed.ok).toBe(false);
    expect(failed.ok ? null : failed.error).toEqual(expect.any(String));

    // The price module's store part: the two pricing calls and nothing else of S5's Pricing, and the store's own health.
    const pricing: Pricing & { readonly extra: () => never } = {
      recordAsk: unused,
      cachedAnswer: unused,
      checksByIds: unused,
      recordMarketWatchRun: unused,
      extra: unused,
    };
    const health = (): never => unused();
    const store = moduleStoreOf({
      meta: { get: unused, put: unused, putDurable: unused },
      archive: { append: unused, appendAnswer: unused, writable: unused, read: unused },
      ninja: { insertPass: unused, newest: unused, payloadOf: unused },
      pricing,
      health,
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
    });
    expect(new Set(Object.keys(store.pricing))).toEqual(
      new Set(['cachedAnswer', 'recordAsk', 'checksByIds', 'recordMarketWatchRun']),
    );
    expect(store.pricing.recordAsk).toBe(pricing.recordAsk);
    expect(store.pricing.cachedAnswer).toBe(pricing.cachedAnswer);
    expect(store.health).toBe(health);

    // The ninja job gets game-data's tradeTagToRefName, and none after a failed init.
    expect(tradeTagsOf(gameData).tradeTagToRefName).toBe(gameData.value.tradeTagToRefName);
    expect(tradeTagsOf(failed)).toEqual({});

    // /status config.poe2League mirrors the trade section's league, '' with none configured.
    expect((await configOf({ contact: 'user@example.com', poe2League: 'Dawn' })).poe2League).toBe(
      'Dawn',
    );
    expect((await configOf(undefined)).poe2League).toBe('');
    // /status config.accountName is the trade section's first own account, '' with none listed.
    expect((await configOf({ ownAccounts: ['Me#1', 'Alt#2'] })).accountName).toBe('Me#1');
    expect((await configOf(undefined)).accountName).toBe('');
  });
});
