// @layer module. A trade-error refusal names a configured league the trade site no longer lists (live 09.12.2026: every
// search in an ended league answered 400 `Invalid query`, whatever the body).
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, type Result, type TradeError } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import type { PricingInput, runPricing } from '@exile-workbench/pricing';
import type { Trade2Client } from '@exile-workbench/trade';
import { beforeAll, describe, expect, it } from 'vitest';
import { archivedRates, ninjaWith } from '../../ladder-ask.testing.ts';
import { basePeers, storeWith, testModuleContext } from '../../module-context.testing.ts';
import { openGameData } from '../../start/game-data.ts';
import { createPaidAsk, type PaidAsk, type PaidAskDeps } from './ask.ts';
import { countingTrade2, health, memoryStore, statusOf } from './ask-testing.ts';
import { priceModule } from './index.ts';
import { listedLeaguesOf, poe2LeagueIds, type ListedLeagues } from './unlisted-league.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const NOW_MS = 1_800_000_000_000;
const INVALID = 'trade2 answered 400: Invalid query';
/** The site's answer to every search in an ended league (live 09.12.2026). */
const SITE_400 = {
  kind: 'trade-error',
  status: 400,
  code: 2,
  message: 'Invalid query',
  class: 'query',
} as const satisfies TradeError;
const STANDARD = {
  id: LeagueIdSchema.parse('Standard'),
  realm: 'poe2',
  text: 'Standard',
} as const;

const RATES = archivedRates(NOW_MS);

const unused = (): never => {
  throw new Error('not used');
};

const ninjaOf = () => ninjaWith(RATES);

/** S4 faked: rung 0 refused as the live site refused it, one search spent. */
const refusedS4 =
  (kind: 'trade-error' | 'upstream'): typeof runPricing =>
  async () =>
    Promise.resolve({
      ok: false,
      error: {
        kind,
        error: kind === 'trade-error' ? INVALID : 'the call failed (network): reset',
        retryAfterMs: null,
        spend: { searches: 1, fetches: 0 },
        steps: [],
      },
    });

/** The trade site's league list as the client holds it; each read counted. */
const listOf = (ids: readonly string[] | null) => {
  const reads = { n: 0 };
  const listedLeagues = async (): Promise<readonly string[] | null> => {
    reads.n += 1;
    return Promise.resolve(ids);
  };
  return { listedLeagues, reads };
};

const depsOf = (run: typeof runPricing, listedLeagues: ListedLeagues): PaidAskDeps => {
  const { pricing } = memoryStore({ readFails: false, nowMs: NOW_MS });
  return {
    recordAsk: pricing.recordAsk,
    cachedAnswer: pricing.cachedAnswer,
    nowMs: () => NOW_MS,
    health: health({ writable: true, nowMs: NOW_MS }),
    tierTable: () => null,
    pseudoTables: () => null,
    ninja: ninjaOf(),
    trade2: countingTrade2().client,
    bankStatus: () => null,
    ownAccounts: () => [],
    clock: { sleep: async () => Promise.resolve(), runId: () => 'c'.repeat(32) },
    signal: new AbortController().signal,
    runPricing: run,
    info: () => undefined,
    listedLeagues,
  };
};

describe('a trade-error refusal and the trade site league list', () => {
  let input: PricingInput | null = null;
  let rung0Hash = '';
  let gameData: Result<GameData, string> | null = null;

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
    if (!gameData.ok) {
      throw new Error(gameData.error);
    }
    const built = gameData.value.buildInput({
      itemText: BELT,
      unidUnique: null,
      league: LEAGUE,
      trade: { collapse: 'api', currency: null, listed: null },
    });
    if (!built.ok || built.value.kind !== 'input') {
      throw new Error('the rare belt builds no input');
    }
    input = built.value.input;
    rung0Hash = built.value.rung0Hash;
  }, 120_000);

  const ask = (): PaidAsk => {
    if (input === null) {
      throw new Error('no input');
    }
    return {
      itemText: BELT,
      league: LEAGUE,
      unit: 'exalted',
      refresh: true,
      input,
      rung0Hash,
      gone: new AbortController().signal,
    };
  };

  it('a 400 in a league the site does not list is no-league, its text naming the league and the listed ones; an agent ask, whose door words no-league itself, keeps trade-error', async () => {
    const { listedLeagues, reads } = listOf(['Standard', 'Hardcore']);
    const answer = await createPaidAsk(depsOf(refusedS4('trade-error'), listedLeagues))(ask());
    expect(statusOf(answer)).toEqual({
      status: 503,
      body: {
        ok: false,
        reason: 'no-league',
        error: `the trade site does not list the league Forbidden Rites (it lists Standard, Hardcore): ${INVALID}`,
        spend: { searches: 1, fetches: 0 },
      },
    });
    expect(reads.n).toBe(1);
    const agent = await createPaidAsk(depsOf(refusedS4('trade-error'), listedLeagues))({
      ...ask(),
      agent: { priority: 'agent', tradeOrigin: 'agent-price', maxAgeMinutes: 0 },
    });
    expect(statusOf(agent)).toMatchObject({ status: 502, body: { reason: 'trade-error' } });
  });

  it('a 400 in a listed league, with an empty list or with no list held, keeps the site text alone', async () => {
    for (const ids of [['Forbidden Rites', 'Standard'], [], null]) {
      const { listedLeagues } = listOf(ids);
      const answer = await createPaidAsk(depsOf(refusedS4('trade-error'), listedLeagues))(ask());
      expect(statusOf(answer)).toMatchObject({ status: 502, body: { error: INVALID } });
    }
  });

  it('the league read rides on the run signal: an ask whose caller left ends its read and does not wait for it', async () => {
    const gone = new AbortController();
    const called = Promise.withResolvers<AbortSignal>();
    const listedLeagues: ListedLeagues = async (signal) => {
      called.resolve(signal);
      return new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          resolve(null);
        });
      });
    };
    const asked = createPaidAsk(depsOf(refusedS4('trade-error'), listedLeagues))({
      ...ask(),
      gone: gone.signal,
    });
    const signal = await called.promise;
    expect(signal.aborted).toBe(false);
    gone.abort();
    expect(signal.aborted).toBe(true);
    expect(statusOf(await asked)).toEqual({ status: null });
  });

  it('a refusal that is not a trade error reads no league list', async () => {
    const { listedLeagues, reads } = listOf(['Standard']);
    const answer = await createPaidAsk(depsOf(refusedS4('upstream'), listedLeagues))(ask());
    expect(statusOf(answer)).toMatchObject({ status: 502, body: { reason: 'upstream' } });
    expect(reads.n).toBe(0);
  });

  it('the module as registered: a first search answered 400 Invalid query names the league from the client list read at click priority', async () => {
    const reads: string[] = [];
    const trade2: Trade2Client = {
      ...countingTrade2().client,
      search: async () => Promise.resolve({ ok: false, error: SITE_400, archived: null }),
      leagues: async (input) => {
        reads.push(input.priority);
        return Promise.resolve({
          ok: true,
          value: { answer: { result: [STANDARD] }, ageMs: 0, lastError: null },
          archived: null,
        });
      },
    };
    const { pricing } = memoryStore({ readFails: false, nowMs: NOW_MS });
    const ctx = testModuleContext('price', {
      gameData: gameData ?? { ok: false, error: 'not built' },
      poe2League: () => LEAGUE,
      store: {
        ...storeWith({
          append: unused,
          appendAnswer: unused,
          appendLine: unused,
          writable: unused,
          read: unused,
        }),
        pricing: { ...pricing, checksByIds: unused, recordMarketWatchRun: unused },
        health: health({ writable: true, nowMs: NOW_MS }),
      },
      peers: { ...basePeers(), ninja: ninjaOf(), trade2 },
    });
    await priceModule.start(ctx, {});
    const res = await ctx.routes.inject({
      method: 'POST',
      url: '/price',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ game: 'poe2', itemText: BELT, unit: 'exalted', refresh: true }),
    });
    await ctx.routes.close();
    expect({ status: res.statusCode, body: res.json<unknown>() }).toEqual({
      status: 503,
      body: {
        ok: false,
        reason: 'no-league',
        error: `the trade site does not list the league Forbidden Rites (it lists Standard): ${INVALID}`,
        spend: { searches: 1, fetches: 0 },
      },
    });
    expect(reads).toEqual(['click']);
  });
});

describe('listedLeaguesOf', () => {
  it('answers null with the trade module off or a failed read, else the ids', async () => {
    const signal = new AbortController().signal;
    const failing: Pick<Trade2Client, 'leagues'> = {
      leagues: async () => Promise.resolve({ ok: false, error: SITE_400, archived: null }),
    };
    const listing: Pick<Trade2Client, 'leagues'> = {
      leagues: async () =>
        Promise.resolve({
          ok: true,
          value: { answer: { result: [STANDARD] }, ageMs: 0, lastError: null },
          archived: null,
        }),
    };
    expect(await listedLeaguesOf(undefined, poe2LeagueIds)(signal)).toBeNull();
    expect(await listedLeaguesOf(failing.leagues, poe2LeagueIds)(signal)).toBeNull();
    expect(await listedLeaguesOf(listing.leagues, poe2LeagueIds)(signal)).toEqual(['Standard']);
  });

  it('answers null for a held list whose refresh failed: a league launched after it was read is never blamed', async () => {
    const stale: Pick<Trade2Client, 'leagues'> = {
      leagues: async () =>
        Promise.resolve({
          ok: true,
          value: { answer: { result: [STANDARD] }, ageMs: 4_000_000, lastError: SITE_400 },
          archived: null,
        }),
    };
    expect(
      await listedLeaguesOf(stale.leagues, poe2LeagueIds)(new AbortController().signal),
    ).toBeNull();
  });
});
