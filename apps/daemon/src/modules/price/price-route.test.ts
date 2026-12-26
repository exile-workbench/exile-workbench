// @layer module. S6 R22, AC20, S1 AC11: POST /price over the real GameData, from the body to a refusal or the unique-candidates answer, each recorded once.
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import {
  CurrencyIdSchema,
  LeagueIdSchema,
  MAX_ITEM_TEXT_LENGTH,
  parseJson,
  type BusFrame,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { PRICING_RULES_VERSION, rateTableOf, type RateTable } from '@exile-workbench/pricing';
import type { Pricing } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ninjaWith } from '../../ladder-ask.testing.ts';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext } from '../../define-module.ts';
import { createServer } from '../../http/server.ts';
import { openGameData } from '../../start/game-data.ts';
import { countingTrade2, health } from './ask-testing.ts';
import { priceModule } from './index.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-unique-unidentified.txt');
const RARE_BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
const PORT = 17_864;
const TOKEN = 'c4'.repeat(32);
const LEAGUE = LeagueIdSchema.parse('Dawn');
const RUN_ID = 'a'.repeat(32);
const WARNING =
  "unidentified unique, not priced: several uniques roll on the base Heavy Belt: Headhunter, Waistgate, Zerphi's Genesis";

const stillClock = {
  nowMs: () => 1_800_000_000_000,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => RUN_ID,
} as const satisfies Clock;

const unused = (): never => {
  throw new Error('not used');
};

const RATES = {
  rateOf: (currency) => ({ chaos: 1, divine: 150, exalted: 0.5 })[String(currency)] ?? null,
  from: { source: 'archived', downloadedMs: 1_799_999_000_000, bodySha256: 'f'.repeat(64) },
} as const satisfies RateTable;

type Recorded = Parameters<Pricing['recordAsk']>[0];

type Rig = {
  readonly app: FastifyInstance;
  readonly asks: Recorded[];
  readonly failed: Error[];
  /** S21: every frame the price module put on its bus. */
  readonly frames: BusFrame[];
};

type Options = {
  readonly gameData: Result<GameData, string>;
  readonly rates: RateTable | null;
  readonly league?: LeagueId | null;
  /** S3's facade for a paid ask; absent = the trade module is off. */
  readonly trade2?: Trade2Client;
};

const rig = async (opts: Options): Promise<Rig> => {
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  const asks: Recorded[] = [];
  const failed: Error[] = [];
  const hubParts = testHubParts('price');
  const frames: BusFrame[] = [];
  hubParts.bus.subscribe((frame) => frames.push(frame));
  const league = opts.league === undefined ? LEAGUE : opts.league;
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
          asks.push(rec);
          return Promise.resolve({ ok: true, value: { rowId: asks.length } });
        },
        cachedAnswer: unused,
        checksByIds: unused,
        recordMarketWatchRun: unused,
      },
      health: health({ writable: true, nowMs: stillClock.nowMs() }),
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
    gameData: opts.gameData,
    poe2League: () => league,
    ownAccounts: () => [],
    dataDir: 'ew-test-data',
    binDir: 'ew-test-bin',
    ...hubParts,
    settingsFile: testSettingsReader(),
    jobs: { define: unused, state: { get: unused, put: unused } },
    status: {
      fail: (error) => {
        failed.push(error);
      },
      off: () => undefined,
    },
    daemon: { view: unused, stop: () => undefined },
    peers: {
      game: () => ({ running: null, reportedAtMs: null }),
      recordViolation: unused,
      bankStatus: () => null,
      ninja: ninjaWith(opts.rates),
      ...(opts.trade2 === undefined ? {} : { trade2: opts.trade2 }),
    },
  };
  await priceModule.start(ctx, {});
  return { app, asks, failed, frames };
};

type Answer = {
  readonly status: number;
  readonly json: Record<string, unknown>;
  readonly retryAfter: number | string | string[] | undefined;
};

const post = async (
  app: FastifyInstance,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Answer> => {
  const res = await app.inject({
    method: 'POST',
    url: '/price',
    headers: {
      host: `127.0.0.1:${String(PORT)}`,
      'content-type': 'application/json',
      'x-apt-token': TOKEN,
      ...headers,
    },
    payload: JSON.stringify(body),
  });
  return { status: res.statusCode, json: res.json(), retryAfter: res.headers['retry-after'] };
};

const ask = (itemText: string): unknown => ({ game: 'poe2', itemText, unit: 'exalted' });

describe('price route', () => {
  let gameData: Result<GameData, string> = { ok: false, error: 'not built' };

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
  }, 120_000);

  it('the Heavy Belt copy with rates ready is 200 no-market with uniqueCandidates, the old warning and spend 0, without rates 503 no-rates, and an x-apt-poe2-league header leaves the configured league', async () => {
    expect(gameData.ok).toBe(true);
    // The rate table S8 builds over a ready view gives the same rates the stub hands back.
    expect(rateTableOf).toBeTypeOf('function');
    expect(RATES.rateOf(CurrencyIdSchema.parse('divine'))).toBe(150);

    const ready = await rig({ gameData, rates: RATES });
    const answer = await post(ready.app, ask(BELT), { 'x-apt-poe2-league': 'Standard' });
    expect(answer.status).toBe(200);
    expect(answer.json).toMatchObject({
      ok: true,
      league: 'Dawn',
      status: 'no-market',
      price: null,
      spend: { searches: 0, fetches: 0 },
      cached: false,
      warnings: [WARNING],
      uniqueCandidates: ['Headhunter', 'Waistgate', "Zerphi's Genesis"],
    });
    await ready.app.close();

    const none = await rig({ gameData, rates: null });
    const noRates = await post(none.app, ask(BELT));
    expect(noRates.status).toBe(503);
    expect(noRates.json).toMatchObject({ ok: false, reason: 'no-rates' });
    expect(none.asks).toMatchObject([{ kind: 'refused', refusal: 'no-rates' }]);
    await none.app.close();

    // A failed EE2 init: the module is failed, its route stays and answers 503 no-game-data.
    const broken = await rig({
      gameData: { ok: false, error: 'game data: no core' },
      rates: RATES,
    });
    expect(broken.failed.map((e) => e.message)).toEqual(['game data: no core']);
    expect(await post(broken.app, ask(BELT))).toEqual({
      status: 503,
      json: { ok: false, error: 'game data: no core', reason: 'no-game-data' },
    });
    await broken.app.close();

    // No league configured: 503 no-league. No token: 401.
    const noLeague = await rig({ gameData, rates: RATES, league: null });
    expect((await post(noLeague.app, ask(BELT))).json).toMatchObject({ reason: 'no-league' });
    expect((await post(noLeague.app, ask(BELT), { 'x-apt-token': '' })).status).toBe(401);
    await noLeague.app.close();
  });

  it('an itemText one character over MAX_ITEM_TEXT_LENGTH answers 400 bad-request naming the field and the limit, records no ask, and any other schema miss keeps the old text', async () => {
    const r = await rig({ gameData, rates: RATES });
    expect(await post(r.app, ask('x'.repeat(MAX_ITEM_TEXT_LENGTH + 1)))).toEqual({
      status: 400,
      json: {
        ok: false,
        error: `itemText is longer than ${String(MAX_ITEM_TEXT_LENGTH)} characters`,
        reason: 'bad-request',
      },
      retryAfter: undefined,
    });
    expect((await post(r.app, { game: 'poe2', itemText: 'x' })).json).toEqual({
      ok: false,
      error: 'the body is not a PriceRequest',
      reason: 'bad-request',
    });
    expect(r.asks).toEqual([]);
    await r.app.close();
  });

  it('a paid ask whose first search the bank refuses budget with retryAfterMs 2500 answers 429 budget with retryAfterSec 3 and Retry-After 3, never a 500 (in-game 01.11 D1)', async () => {
    const counted = countingTrade2();
    const trade2: Trade2Client = {
      ...counted.client,
      search: async () =>
        Promise.resolve({
          ok: false,
          error: { kind: 'refused', reason: 'budget', retryAfterMs: 2500, detail: 'wait-bound' },
          archived: null,
        }),
    };
    const paid = await rig({ gameData, rates: RATES, trade2 });
    const answer = await post(paid.app, {
      game: 'poe2',
      itemText: RARE_BELT,
      unit: 'exalted',
      refresh: true,
    });
    expect(answer).toEqual({
      status: 429,
      json: {
        ok: false,
        error: 'the call was refused (budget): wait-bound',
        reason: 'budget',
        retryAfterSec: 3,
      },
      retryAfter: '3',
    });
    expect(paid.asks).toMatchObject([{ kind: 'refused', refusal: 'budget', searches: 0 }]);
    await paid.app.close();
  });
});

describe('ask id header', () => {
  let gameData: Result<GameData, string> = { ok: false, error: 'not built' };

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
  }, 120_000);

  it('a valid id reaches the paid ask, and absent, empty, 15-character or non-hex ids answer as no header with no frame', async () => {
    const ASK = '0123456789abcdef';
    const trade2: Trade2Client = {
      ...countingTrade2().client,
      search: async () =>
        Promise.resolve({
          ok: false,
          error: { kind: 'refused', reason: 'budget', retryAfterMs: 2500, detail: 'wait-bound' },
          archived: null,
        }),
    };
    const paidAsk = { game: 'poe2', itemText: RARE_BELT, unit: 'exalted', refresh: true };
    const askWith = async (headers: Record<string, string>) => {
      const paid = await rig({ gameData, rates: RATES, trade2 });
      const answer = await post(paid.app, paidAsk, headers);
      await paid.app.close();
      return { answer, rows: paid.asks, frames: paid.frames };
    };

    const bare = await askWith({});
    const valid = await askWith({ 'x-ew-ask': ASK });
    const others = [
      await askWith({ 'x-ew-ask': '' }),
      await askWith({ 'x-ew-ask': ASK.slice(1) }),
      await askWith({ 'x-ew-ask': 'g'.repeat(16) }),
    ];

    // The id reached the paid ask: its run published the first search's frame under it, nothing else changed.
    expect(valid.answer).toEqual(bare.answer);
    expect(valid.rows).toEqual(bare.rows);
    expect(valid.frames.map((f) => (f.type === 'hello' ? null : [f.type, f.kind, f.data]))).toEqual(
      [
        [
          'telemetry',
          'price.progress',
          {
            ask: ASK,
            phase: 'searching',
            search: { n: 1, of: 5 },
            wait: null,
            provisional: null,
          },
        ],
      ],
    );
    expect(bare.frames).toEqual([]);
    for (const other of others) {
      expect(other.answer).toEqual(bare.answer);
      expect(other.frames).toEqual([]);
    }
  });
});

describe('price recording', () => {
  let gameData: Result<GameData, string> = { ok: false, error: 'not built' };

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
  }, 120_000);

  it('a refused text calls recordAsk once with kind refused and its reason, and the Heavy Belt candidates answer calls it once with kind run and spend 0', async () => {
    const refused = await rig({ gameData, rates: RATES });
    const plain =
      'Item Class: Rings\nRarity: Rare\nGale Loop\nRuby Ring\n--------\n+10 to maximum Life';
    const answer = await post(refused.app, ask(plain));
    expect(answer.status).toBe(400);
    expect(answer.json).toMatchObject({ ok: false, reason: 'not-advanced' });
    expect(refused.asks).toHaveLength(1);
    expect(refused.asks[0]).toMatchObject({
      kind: 'refused',
      refusal: 'not-advanced',
      league: LEAGUE,
      itemText: plain,
      runId: null,
      answer: null,
      searches: 0,
      fetches: 0,
    });
    await refused.app.close();

    const run = await rig({ gameData, rates: RATES });
    expect((await post(run.app, ask(BELT))).status).toBe(200);
    expect(run.asks).toHaveLength(1);
    const [rec] = run.asks;
    expect(rec).toMatchObject({
      kind: 'run',
      runId: RUN_ID,
      league: LEAGUE,
      status: 'no-market',
      refusal: null,
      searches: 0,
      fetches: 0,
      // S12a R30, R31: an unpaid run read no own-accounts list, so its row never hits.
      rulesV: PRICING_RULES_VERSION,
      ownKey: null,
    });
    const stored = parseJson(rec?.answer ?? 'null', z.unknown(), 'answer');
    expect(stored.ok && stored.value).toMatchObject({
      runId: RUN_ID,
      uniqueCandidates: ['Headhunter', 'Waistgate', "Zerphi's Genesis"],
    });
    await run.app.close();
  });

  it("each row's origin is the x-ew-caller main passed on, panel or quick, and overlay for none or an unknown one (in-game 01.11 D7)", async () => {
    const callers = await rig({ gameData, rates: RATES });
    await post(callers.app, ask(BELT), { 'x-ew-caller': 'panel' });
    await post(callers.app, ask(BELT), { 'x-ew-caller': 'quick' });
    await post(callers.app, ask(BELT));
    await post(callers.app, ask(BELT), { 'x-ew-caller': 'market-watch' });
    expect(callers.asks.map((rec) => rec.origin)).toEqual(['panel', 'quick', 'overlay', 'overlay']);
    await callers.app.close();
  });
});
