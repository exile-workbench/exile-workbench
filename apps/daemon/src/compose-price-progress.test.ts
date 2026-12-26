// @layer module. S21 R12, R13, AC31: the daemon's real bank and trade modules composed by the module registry over a
// fake trade transport and a fake clock, the price module's paid ask over the composed trade2 peer: the second search
// waits behind the full search window, so its frame carries the bank's projected wait and the next one clears it. The
// hooks cross both forwardings (trade's acquireOf, the bank's bankAcquire peer); one that drops them loses the frame.
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJson,
  PriceRunSchema,
  type PriceProgress,
  type PriceRun,
  type Result,
} from '@exile-workbench/contracts';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import type { PricingInput, runPricing } from '@exile-workbench/pricing';
import type { StoreReadError } from '@exile-workbench/store';
import { createTestStore } from '@exile-workbench/store/testing';
import type { TradeTransport } from '@exile-workbench/trade';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { archivedRates, ninjaWith } from './ladder-ask.testing.ts';
import type { Clock } from './adapters/clock.ts';
import { defineModule, type DaemonView, type Peers } from './define-module.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { registerModules, type RegistryRow } from './modules.ts';
import { testSettingsReader } from './settings-file.testing.ts';
import { openGameData } from './start/game-data.ts';
import { bankModule } from './modules/bank/index.ts';
import { tradeModule } from './modules/trade/index.ts';
import { createPaidAsk } from './modules/price/index.ts';
import { migrationFolders } from './migration-folders.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../packages/game-data/', import.meta.url));
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
const RING = readFixture('packages/contracts/fixtures/price/run-ring.json');
const LEAGUE = LeagueIdSchema.parse('Dawn');
const NOW_MS = 1_800_000_000_000;
const ASK = '0123456789abcdef';

const unused = (): never => {
  throw new Error('not used');
};

/** The daemon's clock with hand-driven monotonic time and timers. */
const fakeClock = () => {
  const state = { mono: 0 };
  const timers = new Set<{ readonly at: number; readonly fn: () => void }>();
  const clock: Clock = {
    nowMs: () => NOW_MS + state.mono,
    monoMs: () => state.mono,
    sleep: async () => Promise.resolve(),
    setTimer: (ms, fn) => {
      const timer = { at: state.mono + ms, fn };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
    random: () => 0,
    runId: () => 'd'.repeat(32),
  };
  const advance = (ms: number): void => {
    state.mono += ms;
    for (const timer of [...timers]) {
      if (timer.at <= state.mono) {
        timers.delete(timer);
        timer.fn();
      }
    }
  };
  return { clock, advance };
};

const RATES = archivedRates(NOW_MS);

const ninjaOf = () => ninjaWith(RATES);

const ringRun = (): PriceRun => {
  const parsed = parseJson(RING, PriceRunSchema, 'PriceRun');
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return parsed.value;
};

/** S4 scripted: two searches, onCall before each. */
const twoSearches: typeof runPricing = async (_input, ctx, deps) => {
  for (const n of [1, 2]) {
    deps.onCall?.({ family: 'search', searchN: n, budget: 5 });
    await deps.search('{"query":{"status":{"option":"securable"}}}', deps.signal);
  }
  return { ok: true, value: { ...ringRun(), runId: ctx.rng(), league: LEAGUE } };
};

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** GGG's trade API faked: a search answers no listings, every other path an empty result. */
const ownTransport = (): TradeTransport => ({
  identity: { id: 'own', account: null, exit: 'direct' },
  send: async (req) =>
    Promise.resolve({
      ok: true,
      value: {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: bytes(
          req.path.includes('/search/') ? '{"id":"q1","result":[],"total":0}' : '{"result":[]}',
        ),
      },
    }),
});

const emptyMeta = () => ({
  get: (): Result<string | null, StoreReadError> => ({ ok: true, value: null }),
  put: () => undefined,
  putDurable: async () => Promise.resolve(),
});

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 0,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [],
});

/** The bank and trade modules registered as the root registers them, the composed peers kept by a stand-in. */
const composed = async (clock: Clock): Promise<Peers> => {
  const seen: { peers: Peers | null } = { peers: null };
  const consumer = defineModule({
    name: 'consumer',
    dependsOn: ['trade'],
    settings: z.strictObject({}),
    optional: false,
    register: async (ctx) => {
      seen.peers = ctx.peers;
      return Promise.resolve({});
    },
  });
  // The bank registers after status: a stand-in (a module test imports no other module's values but the composed ones).
  const status = defineModule({
    name: 'status',
    dependsOn: [],
    settings: z.strictObject({}),
    optional: false,
    register: async () => Promise.resolve({}),
  });
  const modules = [status, bankModule, tradeModule, consumer];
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
        meta: emptyMeta(),
        archive: {
          append: async () =>
            Promise.resolve({ ok: true, value: { file: 'a.jsonl', offset: 0, length: 1 } }),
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
        transports: [ownTransport()],
        session: {
          source: async () => Promise.resolve({ ok: true, value: 'abc123' }),
          save: async () => Promise.resolve({ ok: true, value: undefined }),
        },
        ownError: null,
        ninja: null,
      },
      gameData: { ok: false, error: 'not built' },
      poe2League: () => LEAGUE,
      ownAccounts: () => [],
      dataDir: 'ew-test-data',
      binDir: 'ew-test-bin',
      ...testHubParts(),
      settingsFile: testSettingsReader(),
      daemon: { view, stop: () => undefined },
    }),
    settingsFor: (name) => (name === 'trade' ? { contact: 'user@example.com' } : {}),
    onStop: () => undefined,
  });
  expect(run).toEqual({ ok: true, value: undefined });
  expect(rows.map((r) => r.state)).toEqual(['ready', 'ready', 'ready', 'ready']);
  if (seen.peers === null) {
    throw new Error('the stand-in did not register');
  }
  return seen.peers;
};

describe('bank wait reaches the panel', () => {
  let input: PricingInput | null = null;
  let rung0Hash = '';

  beforeAll(async () => {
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
    input = built.value.input;
    rung0Hash = built.value.rung0Hash;
  }, 120_000);

  it('the composed bank, trade and price modules over a fake transport with a full search window publish the projected search wait and then its clearing, and a forwarding that drops the hooks is named by the missing frame', async () => {
    if (input === null) {
      throw new Error('no input');
    }
    const { clock, advance } = fakeClock();
    const peers = await composed(clock);
    const frames: PriceProgress[] = [];
    const { store } = createTestStore({ folders: migrationFolders(), now: NOW_MS });
    const paid = createPaidAsk({
      // The rows are the price module's own tests'; here they only need to be written.
      recordAsk: async () => Promise.resolve({ ok: true, value: { rowId: 1 } }),
      cachedAnswer: () => ({ ok: true, value: null }),
      nowMs: clock.nowMs,
      health: store.health,
      tierTable: () => null,
      pseudoTables: () => null,
      ninja: ninjaOf(),
      trade2: peers.trade2,
      bankStatus: peers.bankStatus,
      ownAccounts: () => [],
      clock,
      signal: new AbortController().signal,
      runPricing: twoSearches,
      info: () => undefined,
      progress: {
        publish: (data) => {
          frames.push(data);
        },
        warn: unused,
      },
    });

    const answer = paid({
      itemText: BELT,
      league: LEAGUE,
      unit: 'exalted',
      refresh: true,
      input,
      rung0Hash,
      gone: new AbortController().signal,
      askId: ASK,
    });
    // The first search took the search window's one cold slot: the second is admitted behind it.
    await vi.waitFor(() => {
      expect(frames.map((f) => f.search?.n)).toContain(2);
    });
    const waited = frames.find((f) => f.wait !== null);
    expect(
      waited?.wait,
      "the second search's projected wait: missing = trade's acquireOf or the bank's bankAcquire peer dropped the hooks",
    ).toEqual({ family: 'search', ms: waited?.wait?.ms });
    expect(waited?.wait?.ms).toBeGreaterThan(0);
    advance(10_000);
    expect((await answer).ok).toBe(true);
    expect(frames.map((f) => [f.search?.n, f.wait === null ? null : f.wait.family])).toEqual([
      [1, null],
      [2, null],
      [2, 'search'],
      [2, null],
    ]);
    expect(frames.every((f) => f.ask === ASK)).toBe(true);
  });
});
