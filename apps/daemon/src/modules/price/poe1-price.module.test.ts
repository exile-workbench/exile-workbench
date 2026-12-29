// @layer module. POST /price for poe1 over the PoE1 route's own store, league and paid ask: two asks of
// one item share one run, no PoE1 league answers no-league, no PoE1 store answers 503 with 0 grants, and the last caller
// hanging up cancels the run and records hung_up client-gone in the PoE1 file only.
import { itemHash, PRICE_RUN_VERSION, type Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import type { runPricing } from '@exile-workbench/pricing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPaidAsk, HUNG_UP, type PaidAsk } from './ask.ts';
import { poe1PassOf as storedPoe1Pass } from '../../poe1-pass.testing.ts';
import { poe1MarketOf } from '../../poe1-run-parts.ts';
import { ownAccountsKey } from './cache-key.ts';
import { countingTrade2, health, memoryStore } from './ask-testing.ts';
import {
  gameDataBuilding,
  inputOf,
  marketOf,
  priceRouteServer,
  pricedRun,
  rulesRig,
  WORLD,
} from './poe1-ask.testing.ts';
import { refusalReply } from './refusal.ts';
import type { Poe1RouteDeps, PriceRouteDeps } from './route.ts';

const PORT = 17_867;
const { league: LEAGUE, now: NOW_MS } = WORLD;

/** The daemon clock held at one wall instant. */
const stillClockAt = (nowMs: number) =>
  ({
    nowMs: () => nowMs,
    monoMs: () => 0,
    sleep: async () => Promise.resolve(),
    setTimer: () => () => undefined,
    random: () => 0,
    runId: () => '0'.repeat(32),
  }) as const;
const TOKEN = 'd7'.repeat(32);
const RARE = 'Item Class: Rings\nRarity: Rare\nDoom Loop\nRuby Ring\n';

/** A run refused the way the pricing run answers a stop: what the fake run returns once it is let go or cancelled. */
const stopped = (): Awaited<ReturnType<typeof runPricing>> => ({
  ok: false,
  error: {
    kind: 'stopping',
    error: 'stopped',
    retryAfterMs: null,
    spend: { searches: 0, fetches: 0 },
    steps: [],
  },
});

type Rig = {
  readonly deps: PriceRouteDeps;
  readonly poe1Rows: ReturnType<typeof memoryStore>['rows'];
  readonly poe2Rows: unknown[];
  readonly runs: { n: number };
  readonly built: { n: number };
  readonly grants: () => number;
  readonly release: () => void;
};

/** A PoE1 GameData whose buildInput answers one ladder input, counting its calls. */
const gameDataOf = (): { readonly gameData: GameData; readonly built: { n: number } } => {
  const built = { n: 0 };
  const gameData = gameDataBuilding(() => {
    built.n += 1;
    return {
      ok: true,
      value: { kind: 'input', input: inputOf(), rung0Hash: 'r1', warnings: [] },
    };
  });
  return { gameData, built };
};

/** The route with a PoE1 part: its own memory store, a counting trade client and a run held until released or cancelled. */
const rigOf = (o: { readonly league?: boolean; readonly store?: boolean } = {}): Rig => {
  const poe1 = memoryStore({ readFails: false, nowMs: NOW_MS });
  const poe2Rows: unknown[] = [];
  const trade = countingTrade2();
  const runs = { n: 0 };
  const { gameData, built } = gameDataOf();
  const { promise: held, resolve: releaseRun } = Promise.withResolvers<undefined>();
  const fakeRun: typeof runPricing = async (_input, _ctx, deps) => {
    runs.n += 1;
    await Promise.race([
      held,
      new Promise((resolve) => {
        deps.signal.addEventListener('abort', resolve, { once: true });
      }),
    ]);
    return stopped();
  };
  const paid = createPaidAsk({
    recordAsk: poe1.pricing.recordAsk,
    cachedAnswer: poe1.pricing.cachedAnswer,
    nowMs: () => NOW_MS,
    health: health({ writable: true, nowMs: NOW_MS }),
    tierTable: () => null,
    pseudoTables: () => null,
    ninja: undefined,
    trade2: trade.client,
    bankStatus: () => null,
    ownAccounts: () => [],
    clock: { sleep: async () => Promise.resolve(), runId: () => 'b'.repeat(32) },
    signal: new AbortController().signal,
    runPricing: fakeRun,
    info: () => undefined,
    poe1: {
      market: marketOf(),
      tierTable: () => null,
      request: () => ({ ok: false, error: { kind: 'not-ported', error: 'unused' } }),
    },
  });
  const poe1Deps: Poe1RouteDeps = {
    gameData: { ok: true, value: gameData },
    league: () => (o.league === false ? null : LEAGUE),
    store:
      o.store === false
        ? { ok: false, error: 'store.unavailable' }
        : { ok: true, value: poe1.pricing },
    rates: () => null,
    nowMs: () => NOW_MS,
    rng: () => 'c'.repeat(32),
    paid,
  };
  const deps: PriceRouteDeps = {
    gameData: { ok: false, error: 'no poe2 data in this test' },
    league: () => null,
    trade: () => ({ collapse: 'api', currency: null, listed: null }),
    ninja: undefined,
    uniquesOnBase: () => new Map(),
    recordAsk: async (row) => {
      poe2Rows.push(row);
      return Promise.resolve({ ok: true, value: { rowId: poe2Rows.length } });
    },
    nowMs: () => NOW_MS,
    rng: () => 'r',
    paid: async () =>
      Promise.resolve({ ok: false, error: refusalReply('upstream', 'the poe2 ask is not used') }),
    poe1: poe1Deps,
  };
  return {
    deps,
    poe1Rows: poe1.rows,
    poe2Rows,
    runs,
    built,
    grants: trade.grants,
    release: () => {
      releaseRun(undefined);
    },
  };
};

const { serve, post, closeAll } = priceRouteServer({ port: PORT, token: TOKEN });

const POE1_ASK = { game: 'poe1', itemText: RARE, unit: 'chaos' } as const;

const paidAsk = (gone: AbortSignal): PaidAsk => ({
  itemText: RARE,
  league: LEAGUE,
  unit: 'chaos',
  refresh: false,
  input: inputOf(),
  rung0Hash: 'r1',
  gone,
});

describe('POST /price poe1', () => {
  afterEach(closeAll);

  it('two asks of one item share one run, no trade.poe1League answers no-league, storeFor poe1 Err answers 503 store-unavailable with 0 grants, and the last caller hanging up cancels the run and records hung_up client-gone in the PoE1 file', async () => {
    // Two asks of one item: the second joins the first one's flight before the run is let go.
    const shared = rigOf();
    const app = await serve(shared.deps);
    const both = Promise.all([post(app, POE1_ASK), post(app, POE1_ASK)]);
    // A poll turn is a macrotask: by then the second ask, which awaits no I/O after its input, has joined the flight.
    await vi.waitFor(() => {
      expect(shared.built.n).toBe(2);
    });
    shared.release();
    const answers = await both;

    const noLeague = rigOf({ league: false });
    const noLeagueAnswer = await post(await serve(noLeague.deps), POE1_ASK);

    const noStore = rigOf({ store: false });
    const noStoreAnswer = await post(await serve(noStore.deps), POE1_ASK);

    // The last caller hangs up: its run is cancelled and written hung_up in the PoE1 file.
    const left = rigOf();
    const gone = new AbortController();
    const paid = left.deps.poe1?.paid;
    if (paid === undefined) {
      throw new Error('no PoE1 paid ask');
    }
    const asked = paid(paidAsk(gone.signal));
    await vi.waitFor(() => {
      expect(left.runs.n).toBe(1);
    });
    gone.abort();
    const hungUp: Result<unknown, unknown> = await asked;

    expect({
      shared: { runs: shared.runs.n, statuses: answers.map((a) => a.statusCode) },
      noLeague: {
        reason: noLeagueAnswer.json<{ reason: string }>().reason,
        poe2: noLeague.poe2Rows,
      },
      noStore: {
        status: noStoreAnswer.statusCode,
        reason: noStoreAnswer.json<{ reason: string }>().reason,
        grants: noStore.grants(),
        runs: noStore.runs.n,
      },
      left: {
        answer: hungUp.ok ? 'answered' : hungUp.error,
        rows: left.poe1Rows.map((row) => [row.kind, row.refusal, row.league]),
        poe2: left.poe2Rows,
      },
    }).toEqual({
      shared: { runs: 1, statuses: [503, 503] },
      noLeague: { reason: 'no-league', poe2: [] },
      noStore: { status: 503, reason: 'store-unavailable', grants: 0, runs: 0 },
      left: { answer: HUNG_UP, rows: [['hung_up', 'client-gone', LEAGUE]], poe2: [] },
    });
  });

  it('game data that did not load answers 503 no-game-data with the cause and runs nothing (S23 R7)', async () => {
    const rig = rigOf();
    const { poe1 } = rig.deps;
    if (poe1 === undefined) {
      throw new Error('no PoE1 part');
    }
    const app = await serve({
      ...rig.deps,
      poe1: { ...poe1, gameData: { ok: false, error: 'apt core: planted' } },
    });

    const answer = await post(app, POE1_ASK);
    expect({ status: answer.statusCode, body: answer.json<unknown>() }).toEqual({
      status: 503,
      body: {
        ok: false,
        reason: 'no-game-data',
        error: 'PoE1 game data did not load: apt core: planted',
      },
    });
    expect(rig.runs.n).toBe(0);
  });

  it('a partial PoE1 copy is asked for as one and its answer is marked partial with the reason, so the overlay copies no price (S23 R37)', async () => {
    const rig = rigOf();
    const { poe1 } = rig.deps;
    if (poe1 === undefined) {
      throw new Error('no PoE1 part');
    }
    const asked: unknown[] = [];
    const gameData = gameDataBuilding((request) => {
      asked.push(request.allowPartial);
      return {
        ok: true,
        value: {
          kind: 'input',
          input: inputOf(),
          rung0Hash: 'r1',
          warnings: ['the copy ends early'],
          partial: { warnings: ['the copy ends early'], refused: 'cut' },
        },
      };
    });
    const ignored: unknown[] = [];
    const app = await serve({
      ...rig.deps,
      poe1: {
        ...poe1,
        gameData: { ok: true, value: gameData },
        paid: async (ask) => {
          ignored.push(ask.ignored);
          return Promise.resolve({ ok: false, error: refusalReply('upstream', 'seen') });
        },
      },
    });

    await post(app, POE1_ASK);

    expect(asked).toEqual([true]);
    expect(ignored).toEqual([['the copy ends early']]);
  });

  it("a row of the rules version before (PoE1's 1 before the learned liquidity, PoE2's 3 before a rare jewel's best subset) is no cache hit and the new row carries the next", async () => {
    const priced = pricedRun();
    if (!priced.ok) {
      throw new Error('the ring run does not parse');
    }
    const asked = async (game: 'poe1' | 'poe2', before: number) => {
      const store = memoryStore({ readFails: false, nowMs: NOW_MS });
      await store.pricing.recordAsk({
        kind: 'run',
        ts: NOW_MS - 1000,
        runId: priced.value.runId,
        replayOf: null,
        league: LEAGUE,
        origin: 'overlay',
        itemHash: itemHash(RARE),
        itemText: RARE,
        rung0Hash: 'r1',
        category: 'Ring',
        status: 'ok',
        answer: JSON.stringify(priced.value),
        answerV: PRICE_RUN_VERSION,
        refusal: null,
        searches: 1,
        fetches: 1,
        rulesV: before,
        ownKey: ownAccountsKey([]),
      });
      const { paid, runs } = rulesRig(store, () => ({
        ...priced,
        value: { ...priced.value, game },
      }));
      const ask = paidAsk(new AbortController().signal);
      const input = { ...inputOf(), game };
      const answers = [await paid({ ...ask, input }), await paid({ ...ask, input })];
      return {
        cached: answers.map((a) => a.ok && a.value.cached),
        runs: runs.n,
        rows: store.rows.map((row) => [row.kind, row.rulesV]),
      };
    };
    for (const [game, before] of [
      ['poe1', 1],
      ['poe2', 3],
    ] as const) {
      expect(await asked(game, before), game).toEqual({
        cached: [false, true],
        runs: 1,
        rows: [
          ['run', before],
          ['run', before + 1],
          ['replay', before + 1],
        ],
      });
    }
  });

  it('a run whose band low is under 2 chaos answers trash fresh and cached, and not for a stackable, a partial ask or PoE2 (S24 R29)', async () => {
    const marks = async (over: Partial<PaidAsk>) => {
      const { paid } = rulesRig(memoryStore({ readFails: false, nowMs: NOW_MS }));
      const ask = { ...paidAsk(new AbortController().signal), ...over };
      const answers = [await paid(ask), await paid(ask)];
      return answers.map((a) => (a.ok ? [a.value.cached, a.value.trash] : a.error));
    };
    const stack = { ...inputOf(), item: { ...inputOf().item, stackSize: 1 } };

    expect(await marks({})).toEqual([
      [false, true],
      [true, true],
    ]);
    expect(await marks({ input: stack })).toEqual([
      [false, undefined],
      [true, undefined],
    ]);
    expect((await marks({ input: { ...inputOf(), game: 'poe2' } }))[0]).toEqual([false, undefined]);
    expect((await marks({ ignored: ['left out: x'] }))[0]).toEqual([false, undefined]);
  });

  it('a ladder run over a PoE1 pass 86400001 ms old answers with the ADR-0011 old-market warning after S4 own, and a fresh pass adds none', async () => {
    const answerAt = async (ageMs: number) => {
      const store = memoryStore({ readFails: false, nowMs: NOW_MS });
      const paid = createPaidAsk({
        recordAsk: store.pricing.recordAsk,
        cachedAnswer: store.pricing.cachedAnswer,
        nowMs: () => NOW_MS,
        health: health({ writable: true, nowMs: NOW_MS }),
        tierTable: () => null,
        pseudoTables: () => null,
        ninja: undefined,
        trade2: countingTrade2().client,
        bankStatus: () => null,
        ownAccounts: () => [],
        clock: { sleep: async () => Promise.resolve(), runId: () => 'b'.repeat(32) },
        signal: new AbortController().signal,
        runPricing: async () => Promise.resolve(pricedRun()),
        info: () => undefined,
        poe1: {
          market: poe1MarketOf({
            clock: { ...stillClockAt(NOW_MS) },
            peers: {
              game: () => ({ running: null, reportedAtMs: null }),
              recordViolation: () => undefined,
              bankStatus: () => null,
              ninjaPoe1: {
                latest: () => storedPoe1Pass(LEAGUE, NOW_MS - ageMs),
                priors: () => [],
                asked: () => storedPoe1Pass(LEAGUE, NOW_MS - ageMs),
                passAgeMs: () => ageMs,
              },
            },
          }),
          tierTable: () => null,
          request: () => ({ ok: false, error: { kind: 'not-ported', error: 'unused' } }),
        },
      });
      const answer = await paid(paidAsk(new AbortController().signal));
      return answer.ok ? answer.value.warnings : answer.error;
    };

    expect(await answerAt(86_400_001)).toEqual([
      "Old prices: poe.ninja's prices for Mercenaries are 24 hours old and may have moved since.",
    ]);
    expect(await answerAt(60_000)).toEqual([]);
  });
});
