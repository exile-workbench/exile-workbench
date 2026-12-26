// @layer module. S13 AC14: the price module's paid ask handed the liquidity module's peer over a real store in a temp
// data folder, as the composition root wires them. The answer reaches the caller before the drain's learn op commits,
// and the drain then consumes the run row.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// eslint-disable-next-line no-restricted-imports -- the test polls the store on real macrotasks
import { setImmediate as onMacrotask, setTimeout as delay } from 'node:timers/promises';
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJson,
  PriceRunSchema,
  type PriceRun,
} from '@exile-workbench/contracts';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import type { runPricing } from '@exile-workbench/pricing';
import type { Store } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { archivedRates, ninjaWith } from './ladder-ask.testing.ts';
import type { Clock } from './adapters/clock.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { testSettingsReader } from './settings-file.testing.ts';
import { moduleStoreOf } from './compose.ts';
import type { BaseContext } from './define-module.ts';
import { liquidityModule } from './modules/liquidity/index.ts';
import { createPaidAsk } from './modules/price/index.ts';
import { openGameData } from './start/game-data.ts';
import { createStoreLog, openDaemonStore } from './start/store.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../packages/game-data/', import.meta.url));
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
const RING = readFixture('packages/contracts/fixtures/price/run-ring.json');
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const NOW_MS = 1_800_000_000_000;
// One store open, EE2's input build and one drain, under gate load.
const TEST_TIMEOUT_MS = 60_000;
const WAIT_MS = 30_000;

const RATES = archivedRates(NOW_MS);

const unused = (): never => {
  throw new Error('not used');
};

const clock = {
  nowMs: () => NOW_MS,
  monoMs: () => 0,
  sleep: async () => onMacrotask(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => 'c'.repeat(32),
} as const satisfies Clock;

const openStore = async (dataDir: string): Promise<Store> => {
  const opened = await openDaemonStore({
    dataDir,
    clock,
    modules: [],
    log: createStoreLog(),
    tailRepair: false,
  });
  if (!opened.ok) {
    throw new Error(`${opened.error.reason}: ${opened.error.detail}`);
  }
  return opened.value;
};

/** Polls `read` on real macrotasks until it holds, bounded. */
const waitFor = async <T>(read: () => T | null): Promise<T> => {
  for (let waited = 0; waited < WAIT_MS; waited += 25) {
    const value = read();
    if (value !== null) {
      return value;
    }
    await delay(25);
  }
  throw new Error('the awaited state never came');
};

const ringRun = (): PriceRun => {
  const parsed = parseJson(RING, PriceRunSchema, 'PriceRun');
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return parsed.value;
};

const trade2 = {
  search: unused,
  fetch: unused,
  exchange: unused,
  leagues: unused,
  tradeData: unused,
  status: unused,
  sessionSaved: unused,
  ownShopSearch: unused,
  history: unused,
  account: unused,
} as const satisfies Trade2Client;

/** The liquidity module started alone over a real store, the daemon already ready; its log lines land in `lines`. */
const liquidityContext = (store: Store, lines: string[]): BaseContext => ({
  name: 'liquidity',
  routes: fastify(),
  logger: pino(
    { level: 'info' },
    {
      write: (line: string) => {
        lines.push(line);
      },
    },
  ),
  clock,
  store: moduleStoreOf(store),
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
  daemon: {
    view: () => ({
      version: '0.0.0',
      revision: 'test',
      port: 0,
      uptimeMs: 0,
      ready: true,
      store: null,
      modules: [],
    }),
    stop: () => undefined,
  },
  peers: {
    game: () => ({ running: null, reportedAtMs: null }),
    recordViolation: unused,
    bankStatus: () => null,
  },
});

describe('learning end to end', () => {
  const dirs: string[] = [];
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closers.splice(0).toReversed()) {
      await close();
    }
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it(
    "a paid ask's answer reaches the caller before its run's learn op commits, and the drain then consumes that row",
    async () => {
      const bundleUrl = await ensureEe2CoreBundle();
      const gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
      if (!gameData.ok) {
        throw new Error(gameData.error);
      }
      const built = gameData.value.buildInput({
        itemText: BELT,
        unidUnique: null,
        league: LEAGUE,
        trade: { collapse: 'app', currency: null, listed: null },
      });
      if (!built.ok || built.value.kind !== 'input') {
        throw new Error('the rare belt builds no input');
      }

      const dataDir = await mkdtemp(join(tmpdir(), 'ew-ask-learning-'));
      dirs.push(dataDir);
      const store = await openStore(dataDir);
      closers.push(store.close);
      const lines: string[] = [];
      const started = await liquidityModule.start(liquidityContext(store, lines), {});
      closers.push(async () => started.stop?.());
      const peer = started.provides?.liquidity;
      if (peer === undefined) {
        throw new Error('the liquidity module provides no peer');
      }
      const answered: typeof runPricing = async (_input, ctx) =>
        Promise.resolve({ ok: true, value: { ...ringRun(), runId: ctx.rng(), league: LEAGUE } });
      const paid = createPaidAsk({
        recordAsk: store.pricing.recordAsk,
        cachedAnswer: store.pricing.cachedAnswer,
        nowMs: () => NOW_MS,
        health: store.health,
        tierTable: () => null,
        pseudoTables: () => null,
        ninja: ninjaWith(RATES),
        trade2,
        bankStatus: () => null,
        ownAccounts: () => [],
        clock: { sleep: async () => Promise.resolve(), runId: () => 'd'.repeat(32) },
        signal: new AbortController().signal,
        runPricing: answered,
        liquidity: (league, category) => peer.view(league, category),
        learned: () => {
          peer.learnSoon();
        },
        info: () => undefined,
      });
      // The module's own first drain over the empty store ends before the ask: its drained line, polled, never a fixed sleep.
      await waitFor(() =>
        lines.some((line) => line.includes('"event":"liquidity.drained"')) ? true : null,
      );

      const answer = await paid({
        itemText: BELT,
        league: LEAGUE,
        unit: 'exalted',
        refresh: false,
        input: built.value.input,
        rung0Hash: built.value.rung0Hash,
        gone: new AbortController().signal,
      });
      expect(answer.ok ? null : answer.error).toBeNull();
      // The answer is back while the run row waits: the drain's heavy read is still on the read worker.
      const atAnswer = store.liquidity.progress();
      expect(atAnswer.ok ? atAnswer.value.lastCheckId : null).toBe(0);

      const consumedId = await waitFor(() => {
        const progress = store.liquidity.progress();
        return progress.ok && progress.value.lastCheckId > 0 ? progress.value.lastCheckId : null;
      });
      expect(consumedId).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );
});
