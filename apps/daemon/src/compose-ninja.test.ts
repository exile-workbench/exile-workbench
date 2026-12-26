// @layer module. S8 R3, spec Q9, Q12: the composition root's poe.ninja transport, the store parts a module gets and the status module's workers and ninja parts.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseJson,
  StatusSchema,
  type Status,
  type WorkerStatus,
} from '@exile-workbench/contracts';
import { priceExchange, rateTableOf, toAgentRates } from '@exile-workbench/pricing';
import type { ArchiveAnswer, NinjaStore } from '@exile-workbench/store';
import type { Dpapi, TradeTransport, TransportRequest } from '@exile-workbench/trade';
import { fastify, type FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { Clock } from './adapters/clock.ts';
import { moduleStoreOf } from './compose.ts';
import { composeTrade } from './compose-trade.ts';
import type { BaseContext, DaemonView, Peers, TradeContext } from './define-module.ts';
import { statusModule } from './modules/status/index.ts';
import type { ComposedTradeOptions } from './start/trade.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { testSettingsReader } from './settings-file.testing.ts';

const CONTACT = 'user@example.com';
const OWN = { id: 'own', account: null, exit: 'direct' } as const;

const stillClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

const fakeDpapi = (): Dpapi => ({
  protect: (plain) => plain.toReversed(),
  unprotect: (blob) => blob.toReversed(),
});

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

type Sent = { readonly url: string; readonly userAgent: string | undefined };

const NINJA_GET = {
  method: 'GET',
  path: '/poe2/api/economy/exchange/current/overview?league=Dawn&type=Currency',
  body: null,
} as const satisfies TransportRequest;

const ninjaOf = (trade: TradeContext): TradeTransport => {
  if (trade.ninja === null) {
    throw new Error('no ninja transport');
  }
  return trade.ninja;
};

const getStatus = async (app: FastifyInstance): Promise<Status> => {
  const answer = await app.inject({ method: 'GET', url: '/status' });
  const parsed = parseJson(answer.body, StatusSchema, 'Status');
  if (!parsed.ok) {
    throw new Error(`GET /status fails Status: ${JSON.stringify(parsed.error.issues)}`);
  }
  return parsed.value;
};

const statusContext = (app: FastifyInstance, peers: Peers): BaseContext => ({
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
  poe2League: () => null,
  ownAccounts: () => [],
  dataDir: 'ew-test-data',
  binDir: 'ew-test-bin',
  ...testHubParts(),
  settingsFile: testSettingsReader(),
  jobs: { define: unused, state: { get: unused, put: unused } },
  status: { fail: () => undefined, off: () => undefined },
  daemon: { view, stop: () => undefined },
  peers,
});

const ANSWER = {
  v: 1,
  id: 'answer-1',
  ts: 1_800_000_000_000,
  durationMs: 12,
  game: 'poe2',
  origin: 'ninja',
  method: 'GET',
  url: `https://poe.ninja${NINJA_GET.path}`,
  status: 200,
  responseHeaders: {},
  body: '{}',
  bodyBase64: null,
  bodyBytes: 2,
  outcome: 'ok',
} as const satisfies ArchiveAnswer;

const JOB_ROW = {
  name: 'ninja-poe2',
  game: 'poe2',
  enabled: true,
  lastTick: null,
  nextTick: 1_800_000_061_000,
  lastOutcome: null,
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'in-process',
  progress: null,
} as const satisfies WorkerStatus;

describe('compose ninja', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("ctx.trade.ninja is one poe.ninja transport with identity own that is not in ctx.trade.transports, it sends with nothing asked first, ctx.store.ninja and ctx.store.archive.appendAnswer reach the store, a missing contact builds no ninja transport (ctx.trade.ninja null), and the status module driven with a peers object directly answers /status workers empty without a workers peer and the peer's rows with one", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'ew-compose-ninja-'));
    dirs.push(dataDir);
    const sent: Sent[] = [];
    const options = (section: unknown): Omit<ComposedTradeOptions, 'own' | 'ninja'> => ({
      inputs: { transports: [] },
      clock: stillClock,
      dataDir,
      section,
      version: '0.1.0',
      http: async (url, init) => {
        sent.push({ url, userAgent: init.headers?.['User-Agent'] });
        return Promise.resolve(new Response('{}', { status: 200 }));
      },
      dpapi: fakeDpapi,
    });
    const signal = new AbortController().signal;

    // One ninja transport, identity own, beside the own transport and never among the transports.
    const trade = composeTrade(options({ contact: CONTACT }));
    const ninja = ninjaOf(trade);
    expect(ninja.identity).toEqual(OWN);
    expect(trade.transports).toHaveLength(1);
    expect(trade.transports).not.toContain(ninja);
    expect(trade.transports[0]?.identity).toEqual(OWN);

    const answered = await ninja.send(NINJA_GET, signal);
    expect(answered.ok).toBe(true);
    expect(sent).toEqual([
      {
        url: `https://poe.ninja${NINJA_GET.path}`,
        userAgent: `ExileWorkbench/0.1.0 (contact: ${CONTACT})`,
      },
    ]);

    // Spec Q12: a missing contact builds no ninja transport.
    expect(composeTrade(options(undefined)).ninja).toBeNull();

    // The store parts a module gets reach the opened store's.
    const calls: string[] = [];
    const ninjaStore: NinjaStore = {
      insertPass: unused,
      newest: (league, n) => {
        calls.push(`newest ${league} ${String(n)}`);
        return { ok: true, value: [] };
      },
      payloadOf: unused,
    };
    const archive: BaseContext['store']['archive'] = {
      append: unused,
      appendAnswer: async (stream, answer) => {
        calls.push(`appendAnswer ${stream} ${answer.url}`);
        return Promise.resolve({ ok: true, value: { file: 'x.jsonl', offset: 0, length: 1 } });
      },
      writable: unused,
      read: unused,
    };
    const store = moduleStoreOf({
      meta: { get: unused, put: unused, putDurable: unused },
      archive,
      ninja: ninjaStore,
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
    });
    expect(store.ninja.newest('Dawn', 1)).toEqual({ ok: true, value: [] });
    const stored = await store.archive.appendAnswer('ninja', ANSWER, signal);
    expect(stored.ok).toBe(true);
    expect(calls).toEqual(['newest Dawn 1', `appendAnswer ninja ${ANSWER.url}`]);

    // Spec Q9: without the peers /status reads workers [] and ninja null, with them their values.
    const bare = useZodProvider(fastify());
    await statusModule.start(
      statusContext(bare, { game: unused, recordViolation: unused, bankStatus: () => null }),
      {},
    );
    const without = await getStatus(bare);
    expect(without.workers).toEqual([]);
    expect(without.ninja).toBeNull();
    await bare.close();

    const full = useZodProvider(fastify());
    await statusModule.start(
      statusContext(full, {
        game: () => ({ running: null, reportedAtMs: null }),
        recordViolation: unused,
        bankStatus: () => null,
        workers: () => [JOB_ROW],
        ninja: {
          view: unused,
          rateTableOf,
          priceExchange,
          toAgentRates,
          passAgeMs: () => 5_400_000.4,
          uniquesAgeMs: () => null,
        },
      }),
      {},
    );
    const withPeers = await getStatus(full);
    expect(withPeers.workers).toEqual([JOB_ROW]);
    expect(withPeers.ninja).toEqual({ passAgeMs: 5_400_000, uniquesAgeMs: null });
    await full.close();
  });
});
