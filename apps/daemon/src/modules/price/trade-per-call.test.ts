// @layer module. S16 R7, AC9: POST /price reads `price.trade` from the published settings per request, its start value when the section fails the schema, logged once.
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import type { BuildRequest, GameData } from '@exile-workbench/game-data';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsFile } from '../../settings-file.testing.ts';
import { priceModule } from './index.ts';

const PORT = 17_865;
const TOKEN = 'c5'.repeat(32);
const LEAGUE = LeagueIdSchema.parse('Dawn');
const START_TRADE = { collapse: 'app', currency: null, listed: null } as const;
const API_TRADE = { collapse: 'api', currency: null, listed: null } as const;

const stillClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => 'b'.repeat(32),
} as const satisfies Clock;

const unused = (): never => {
  throw new Error('not used');
};

type Rig = {
  readonly app: FastifyInstance;
  /** The `trade` member of each buildInput call, in order. */
  readonly trades: BuildRequest['trade'][];
  /** The message of each log line at warn or above. */
  readonly warnings: string[];
  readonly settings: ReturnType<typeof testSettingsFile>;
};

// buildInput records the trade options and refuses, so a POST ends before any paid ask.
const recordingGameData = (trades: BuildRequest['trade'][]): GameData => ({
  buildInput: (req) => {
    trades.push(req.trade);
    return { ok: false, error: { reason: 'not-ported', error: 'item kind not ported: test' } };
  },
  buildListingInput: () => ({
    ok: false,
    error: { reason: 'not-ported', error: 'item kind not ported: test' },
  }),
  tradeTagToRefName: () => new Map(),
  tierTable: () => null,
  pseudoTables: () => null,
});

const rig = async (): Promise<Rig> => {
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  const trades: BuildRequest['trade'][] = [];
  const warnings: string[] = [];
  const logger = pino(
    { level: 'warn' },
    {
      write: (line: string) => {
        const parsed = parseJson(line, z.looseObject({ msg: z.string() }), 'log line');
        warnings.push(parsed.ok ? parsed.value.msg : line);
      },
    },
  );
  const settings = testSettingsFile({ v: 1, price: { trade: START_TRADE } });
  const ctx: BaseContext = {
    name: 'price',
    routes: app,
    logger,
    clock: stillClock,
    store: {
      meta: { get: unused, put: unused, putDurable: unused },
      archive: { append: unused, appendAnswer: unused, writable: unused, read: unused },
      ninja: { insertPass: unused, newest: unused, payloadOf: unused },
      pricing: {
        recordAsk: async () => Promise.resolve({ ok: true, value: { rowId: 1 } }),
        cachedAnswer: unused,
        checksByIds: unused,
        recordMarketWatchRun: unused,
      },
      health: unused,
      marketWatch: { queueView: unused, defer: unused, passTail: unused },
      salesWatch: { record: unused, newestStamps: unused, salesPage: unused },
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
    },
    trade: {
      transports: [],
      session: null,
      ownError: null,
      ninja: null,
    },
    gameData: { ok: true, value: recordingGameData(trades) },
    poe2League: () => LEAGUE,
    ownAccounts: () => [],
    dataDir: 'ew-test-data',
    binDir: 'ew-test-bin',
    ...testHubParts(),
    settingsFile: settings,
    jobs: { define: unused, state: { get: unused, put: unused } },
    status: { fail: () => undefined, off: () => undefined },
    daemon: { view: unused, stop: () => undefined },
    peers: {
      game: () => ({ running: null, reportedAtMs: null }),
      recordViolation: unused,
      bankStatus: () => null,
    },
  };
  await priceModule.start(ctx, { trade: START_TRADE });
  return { app, trades, warnings, settings };
};

const post = async (app: FastifyInstance): Promise<number> => {
  const res = await app.inject({
    method: 'POST',
    url: '/price',
    headers: {
      host: `127.0.0.1:${String(PORT)}`,
      'content-type': 'application/json',
      'x-apt-token': TOKEN,
    },
    payload: JSON.stringify({ game: 'poe2', itemText: 'Item Class: Belts', unit: 'exalted' }),
  });
  return res.statusCode;
};

describe('price trade per call', () => {
  it('after the published price section changes collapse to api the next POST /price hands buildInput api with no restart, and a section failing the schema uses the start value and logs once', async () => {
    const r = await rig();
    await post(r.app);
    await r.settings.update('price', { trade: API_TRADE });
    await post(r.app);
    await r.settings.update('price', { trade: { collapse: 'bogus' } });
    await post(r.app);
    await post(r.app);
    await r.app.close();
    expect(r.trades).toEqual([START_TRADE, API_TRADE, START_TRADE, START_TRADE]);
    expect(r.warnings.filter((msg) => msg === 'price.trade-unreadable')).toHaveLength(1);
  });
});
