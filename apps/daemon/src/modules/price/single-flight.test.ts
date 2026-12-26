// @layer module. A paid run over the real GameData and the pricing run is cancelled by its sole client's hang-up (the search in flight completes) and ends `stopping` on the daemon's stop.
// eslint-disable-next-line no-restricted-imports -- the hang-up needs a real client socket: inject cannot close the client side mid-request
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, QueryIdSchema, type Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import type { Pricing } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { archivedRates, ninjaWith, storeHealth } from '../../ladder-ask.testing.ts';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { openGameData } from '../../start/game-data.ts';
import { priceModule } from './index.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
const TOKEN = 'c5'.repeat(32);
const LEAGUE = LeagueIdSchema.parse('Dawn');
const NOW_MS = 1_800_000_000_000;
const QUERY_ID = QueryIdSchema.parse('q1');

const RATES = archivedRates(NOW_MS);

type Row = Parameters<Pricing['recordAsk']>[0];

const unused = (): never => {
  throw new Error('not used');
};

const deferred = <T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } => {
  const box: { resolve: (value: T) => void } = { resolve: () => undefined };
  const promise = new Promise<T>((resolve) => {
    box.resolve = resolve;
  });
  return {
    promise,
    resolve: (value) => {
      box.resolve(value);
    },
  };
};

const stillClock = {
  nowMs: () => NOW_MS,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => 'c'.repeat(32),
} as const satisfies Clock;

const health = () => storeHealth({ checkedAtMs: NOW_MS });

const ninjaOf = () => ninjaWith(RATES);

type Trade2Fake = {
  readonly client: Trade2Client;
  /** Resolves at the run's first search. */
  readonly firstSearch: Promise<void>;
  /** Lets the held first search answer. */
  readonly release: () => void;
  readonly searches: () => number;
};

const ABORTED = {
  ok: false,
  error: {
    kind: 'transport',
    cause: 'aborted',
    status: null,
    detail: 'the call was aborted',
    retryAfterMs: null,
  },
  archived: null,
} as const;

/**
 * The trade client's facade: the first search waits for `release` or the run's signal (the trade client answers an aborted call
 * `transport` `aborted`), every search finds nothing, so the pricing run walks its rungs and ends on its own. A search
 * whose `acquireSignal` aborted before its grant is withdrawn unsent.
 */
const trade2Fake = (): Trade2Fake => {
  const first = deferred<undefined>();
  const released = deferred<undefined>();
  const sent = { searches: 0 };
  const client: Trade2Client = {
    search: async (input) => {
      if (input.acquireSignal?.aborted === true) {
        return ABORTED;
      }
      sent.searches += 1;
      if (sent.searches === 1) {
        first.resolve(undefined);
        const aborted = new Promise<'aborted'>((resolve) => {
          input.signal.addEventListener('abort', () => {
            resolve('aborted');
          });
        });
        const how = await Promise.race([released.promise, aborted]);
        if (how === 'aborted') {
          return ABORTED;
        }
      }
      return {
        ok: true,
        value: {
          answer: { id: QUERY_ID, result: [], total: 0 },
          body: input.body,
          archived: null,
          recordId: null,
        },
        archived: null,
      };
    },
    fetch: unused,
    exchange: unused,
    leagues: unused,
    tradeData: unused,
    status: unused,
    sessionSaved: unused,
    ownShopSearch: unused,
    history: unused,
    account: unused,
  };
  return {
    client,
    firstSearch: first.promise.then(() => undefined),
    release: () => {
      released.resolve(undefined);
    },
    searches: () => sent.searches,
  };
};

type Rig = {
  readonly app: FastifyInstance;
  readonly rows: Row[];
  /** Resolves at the first recordAsk. */
  readonly recorded: Promise<void>;
  readonly stop: () => Promise<void>;
};

const rig = async (
  gameData: Result<GameData, string>,
  trade2: Trade2Client,
  beforeRoutes: (app: FastifyInstance) => void = () => undefined,
): Promise<Rig> => {
  const app = createServer({ port: 0, token: TOKEN, logger: pino({ level: 'silent' }) });
  beforeRoutes(app);
  const rows: Row[] = [];
  const recorded = deferred<undefined>();
  const ctx: BaseContext = {
    name: 'price',
    routes: app,
    logger: pino({ level: 'silent' }),
    clock: stillClock,
    store: {
      meta: { get: unused, put: unused, putDurable: unused },
      archive: { append: unused, appendAnswer: unused, writable: unused, read: unused },
      ninja: { insertPass: unused, newest: unused, payloadOf: unused },
      pricing: {
        recordAsk: async (rec) => {
          rows.push(rec);
          recorded.resolve(undefined);
          return Promise.resolve({ ok: true, value: { rowId: rows.length } });
        },
        cachedAnswer: () => ({ ok: true, value: null }),
        checksByIds: unused,
        recordMarketWatchRun: unused,
      },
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
    },
    trade: {
      transports: [],
      session: null,
      ownError: null,
      ninja: null,
    },
    gameData,
    poe2League: () => LEAGUE,
    ownAccounts: () => [],
    dataDir: 'ew-test-data',
    binDir: 'ew-test-bin',
    ...testHubParts(),
    settingsFile: testSettingsReader(),
    jobs: { define: unused, state: { get: unused, put: unused } },
    status: { fail: unused, off: () => undefined },
    daemon: { view: unused, stop: () => undefined },
    peers: {
      game: () => ({ running: null, reportedAtMs: null }),
      recordViolation: unused,
      bankStatus: () => null,
      ninja: ninjaOf(),
      trade2,
    },
  };
  const started = await priceModule.start(ctx, {});
  return {
    app,
    rows,
    recorded: recorded.promise.then(() => undefined),
    stop: async () => started.stop?.(),
  };
};

const BODY = JSON.stringify({ game: 'poe2', itemText: BELT, unit: 'exalted' });

/** Binds the server to a free loopback port and answers the Host it takes: its guard knows the port only once bound. */
const listen = async (
  app: FastifyInstance,
): Promise<{ readonly host: string; readonly port: number }> => {
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  const port = typeof address === 'object' && address !== null ? address.port : -1;
  return { host: `127.0.0.1:${String(port)}`, port };
};

/** A real client over a loopback socket: it sends the ask, then hangs up once `hangUp` resolves. */
const askThenHangUp = async (port: number, hangUp: Promise<void>): Promise<'hung up'> => {
  const req = request({
    host: '127.0.0.1',
    port,
    method: 'POST',
    path: '/price',
    headers: {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(BODY),
      'x-apt-token': TOKEN,
    },
  });
  const closed = new Promise<'hung up'>((resolve) => {
    req.on('error', () => {
      resolve('hung up');
    });
    req.on('close', () => {
      resolve('hung up');
    });
  });
  req.end(BODY);
  await hangUp;
  req.destroy();
  return closed;
};

describe('single-flight', () => {
  let gameData: Result<GameData, string> = { ok: false, error: 'not built' };
  const apps: FastifyInstance[] = [];

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
  }, 120_000);

  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
  });

  it('a client disconnect after the first search cancels the run: the search in flight completes, no further search, recordAsk once as hung_up client-gone with its spend; a daemon stop ends the run stopping', async () => {
    expect(gameData.ok).toBe(true);

    // The sole client hangs up while the first search is in flight: that search completes, the run asks no more.
    const trade = trade2Fake();
    const hungUp = await rig(gameData, trade.client);
    apps.push(hungUp.app);
    const { port } = await listen(hungUp.app);
    expect(await askThenHangUp(port, trade.firstSearch)).toBe('hung up');
    expect(hungUp.rows).toHaveLength(0);
    trade.release();
    await hungUp.recorded;
    expect(hungUp.rows).toHaveLength(1);
    expect(hungUp.rows[0]).toMatchObject({
      kind: 'hung_up',
      // The run id the pricing run drew, though the pricing run ended the cancelled run as a refusal.
      runId: 'c'.repeat(32),
      refusal: 'client-gone',
      searches: 1,
      fetches: 0,
      rulesV: null,
    });
    expect(trade.searches()).toBe(1);

    // The daemon stops mid-run: the held search aborts and the run ends `stopping`, recorded once.
    const held = trade2Fake();
    const stopped = await rig(gameData, held.client);
    apps.push(stopped.app);
    const { host } = await listen(stopped.app);
    const answer = stopped.app.inject({
      method: 'POST',
      url: '/price',
      headers: { host, 'content-type': 'application/json', 'x-apt-token': TOKEN },
      payload: BODY,
    });
    await held.firstSearch;
    await stopped.stop();
    const res = await answer;
    expect({ status: res.statusCode, json: res.json<unknown>() }).toMatchObject({
      status: 503,
      json: { ok: false, reason: 'stopping' },
    });
    expect(stopped.rows.map((row) => [row.kind, row.refusal])).toEqual([['refused', 'stopping']]);
  });

  it('a client whose socket closed before the handler ran gets one hung_up row with spend 0 and no search', async () => {
    expect(gameData.ok).toBe(true);
    const trade = trade2Fake();
    trade.release();
    // The client is gone once its body is read: the socket closes before the price handler runs.
    const gone = await rig(gameData, trade.client, (app) => {
      app.addHook('preHandler', async (req) => {
        req.socket.destroy();
        return Promise.resolve();
      });
    });
    apps.push(gone.app);
    const { port } = await listen(gone.app);
    expect(await askThenHangUp(port, gone.recorded)).toBe('hung up');
    expect(gone.rows).toHaveLength(1);
    expect(gone.rows[0]).toMatchObject({
      kind: 'hung_up',
      runId: null,
      status: null,
      answer: null,
      searches: 0,
      fetches: 0,
    });
    expect(trade.searches()).toBe(0);
  });
});
