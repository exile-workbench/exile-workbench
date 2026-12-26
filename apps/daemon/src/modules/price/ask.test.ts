// @layer module. The paid ask's 48 h cache, its single-flight entry and the store refusals, over the real GameData input.
// lift-verified 2026-10-31 max-lines fires once without it (the file holds 457 lines)
/* eslint-disable max-lines -- the overlay's ask cases and the liquidity module's two liquidity cases share the one GameData input beforeAll builds; a second file would build it twice */
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJson,
  PriceRefusalSchema,
  PriceRunSchema,
  type PriceRun,
  type Result,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import {
  PRICING_RULES_VERSION,
  runPricing,
  type PricingInput,
  type PseudoTables,
  type RateTable,
  type RunContext,
} from '@exile-workbench/pricing';
import type { Pricing } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import { beforeAll, describe, expect, it } from 'vitest';
import { archivedRates, ninjaWith } from '../../ladder-ask.testing.ts';
import type { Peers } from '../../define-module.ts';
import { openGameData } from '../../start/game-data.ts';
import { ownAccountsKey } from './cache-key.ts';
import { createPaidAsk, type PaidAsk, type PaidAskDeps } from './ask.ts';
import { countingTrade2, health, memoryStore, statusOf } from './ask-testing.ts';

const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const BELT = readFixture('packages/game-data/test/fixtures/poe2/tfx/belt-rare.txt');
const RING = readFixture('packages/contracts/fixtures/price/run-ring.json');
const LEAGUE = LeagueIdSchema.parse('Dawn');
const RUN_ID = 'b'.repeat(32);
const NOW_MS = 1_800_000_000_000;
const HOUR_MS = 3_600_000;

const RATES = archivedRates(NOW_MS);

const ninjaOf = () => ninjaWith(RATES);

const ringRun = (): PriceRun => {
  const parsed = parseJson(RING, PriceRunSchema, 'PriceRun');
  if (!parsed.ok) {
    throw new Error('run-ring.json does not parse');
  }
  return parsed.value;
};

/** The pricing run faked: each call counted, its run held until `release`. */
const fakeS4 = () => {
  const { promise: opened, resolve } = Promise.withResolvers<undefined>();
  const calls: { storeWritable: boolean; ownAccounts: readonly string[] }[] = [];
  const run: typeof runPricing = async (_input, ctx) => {
    calls.push({ storeWritable: ctx.storeWritable, ownAccounts: ctx.ownAccounts });
    await opened;
    return {
      ok: true,
      value: {
        ...ringRun(),
        runId: ctx.rng(),
        league: LEAGUE,
        spend: { searches: 2, fetches: 1 },
      },
    };
  };
  const release = (): void => {
    resolve(undefined);
  };
  return { run, calls, release };
};

type Options = {
  readonly runPricing: typeof runPricing;
  readonly pricing: Pick<Pricing, 'recordAsk' | 'cachedAnswer'>;
  readonly trade2: Trade2Client;
  readonly writable?: boolean;
  readonly now?: { ms: number };
};

const depsOf = (opts: Options): PaidAskDeps => {
  const now = opts.now ?? { ms: NOW_MS };
  return {
    recordAsk: opts.pricing.recordAsk,
    cachedAnswer: opts.pricing.cachedAnswer,
    nowMs: () => now.ms,
    health: health({ writable: opts.writable ?? true, nowMs: NOW_MS }),
    tierTable: () => null,
    pseudoTables: () => null,
    ninja: ninjaOf(),
    trade2: opts.trade2,
    bankStatus: () => null,
    ownAccounts: () => [],
    clock: { sleep: async () => Promise.resolve(), runId: () => RUN_ID },
    signal: new AbortController().signal,
    runPricing: opts.runPricing,
    info: () => undefined,
  };
};

describe('price ask', () => {
  let input: PricingInput | null = null;
  let rung0Hash = '';

  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    const gameData: Result<GameData, string> = await openGameData(
      { dir: GAME_DATA_DIR, bundleUrl },
      () => undefined,
    );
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

  const ask = (over: Partial<PaidAsk> = {}): PaidAsk => {
    if (input === null) {
      throw new Error('no input');
    }
    return {
      itemText: BELT,
      league: LEAGUE,
      unit: 'exalted',
      refresh: false,
      input,
      rung0Hash,
      gone: new AbortController().signal,
      ...over,
    };
  };

  describe('paid ask', () => {
    /** The pricing run faked: answers the ring run at once and keeps each run context's liquidity members. */
    const capturing = () => {
      const seen: Pick<RunContext, 'liquidity' | 'liquidityError'>[] = [];
      const run: typeof runPricing = async (_input, ctx) => {
        seen.push({
          ...('liquidity' in ctx ? { liquidity: ctx.liquidity } : {}),
          ...('liquidityError' in ctx ? { liquidityError: ctx.liquidityError } : {}),
        });
        return Promise.resolve({
          ok: true,
          value: { ...ringRun(), runId: ctx.rng(), league: LEAGUE },
        });
      };
      return { run, seen };
    };

    it("the run's context carries the liquidity view read once for its league and category, null with liquidityError on an unreadable read, and no member when no liquidity dep is handed", async () => {
      const view = new Map([['explicit.stat_1', { ewma: 4, samples: 2 }]]);
      const reads: [string, string | null][] = [];
      const s4 = capturing();
      const store = memoryStore({ readFails: false, nowMs: NOW_MS });
      const trade = countingTrade2();
      const base = depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client });
      await createPaidAsk({
        ...base,
        liquidity: (league, category) => {
          reads.push([league, category]);
          return { view };
        },
      })(ask());
      await createPaidAsk({ ...base, liquidity: () => ({ unreadable: 'store.read' }) })(
        ask({ refresh: true }),
      );
      await createPaidAsk(base)(ask({ refresh: true }));

      expect(reads).toEqual([[LEAGUE, input?.item.category ?? null]]);
      expect(s4.seen).toEqual([
        { liquidity: view },
        { liquidity: null, liquidityError: 'store.read' },
        {},
      ]);
    });

    it("runPricing receives the game data's pseudoTables in its context, and no pseudoTables member when game data answers null", async () => {
      const tables: PseudoTables = { rules: [], statByRef: () => [], elements: new Map() };
      const seen: (PseudoTables | 'absent')[] = [];
      const run: typeof runPricing = async (_input, ctx) => {
        seen.push('pseudoTables' in ctx ? (ctx.pseudoTables ?? 'absent') : 'absent');
        expect(['pseudoTables' in ctx, ctx.pseudoTables === undefined]).not.toEqual([true, true]);
        return Promise.resolve({
          ok: true,
          value: { ...ringRun(), runId: ctx.rng(), league: LEAGUE },
        });
      };
      const store = memoryStore({ readFails: false, nowMs: NOW_MS });
      const trade = countingTrade2();
      const base = depsOf({ runPricing: run, pricing: store.pricing, trade2: trade.client });
      await createPaidAsk({ ...base, pseudoTables: () => tables })(ask());
      await createPaidAsk(base)(ask({ refresh: true }));

      expect(seen).toEqual([tables, 'absent']);
    });

    it('the learn trigger runs once after a run row recorded Ok, never after a refused, replayed or failed row, and the answer resolves before a trigger that never settles', async () => {
      const s4 = capturing();
      const store = memoryStore({ readFails: false, nowMs: NOW_MS });
      const trade = countingTrade2();
      const triggers: string[] = [];
      const drains: Promise<never>[] = [];
      const paid = createPaidAsk({
        ...depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client }),
        learned: () => {
          triggers.push('learn');
          // A drain that never settles: the trigger hands it nothing to await.
          drains.push(new Promise<never>(() => undefined));
        },
      });
      expect((await paid(ask())).ok).toBe(true);
      expect(triggers).toEqual(['learn']);
      expect(drains).toHaveLength(1);
      // A cached replay records a replay row, not a run: no trigger.
      expect((await paid(ask())).ok).toBe(true);
      expect(triggers).toEqual(['learn']);

      const refusing: typeof runPricing = async () =>
        Promise.resolve({
          ok: false,
          error: {
            kind: 'budget',
            error: 'refused',
            retryAfterMs: null,
            spend: { searches: 0, fetches: 0 },
            steps: [],
          },
        });
      await createPaidAsk({
        ...depsOf({ runPricing: refusing, pricing: store.pricing, trade2: trade.client }),
        learned: () => triggers.push('refused'),
      })(ask({ refresh: true }));
      const failingRow: Pick<Pricing, 'recordAsk' | 'cachedAnswer'> = {
        recordAsk: async () =>
          Promise.resolve({ ok: false, error: { code: 'store.write', detail: 'disk full' } }),
        cachedAnswer: () => ({ ok: true, value: null }),
      };
      await createPaidAsk({
        ...depsOf({ runPricing: capturing().run, pricing: failingRow, trade2: trade.client }),
        learned: () => triggers.push('failed'),
      })(ask({ refresh: true }));
      expect(triggers).toEqual(['learn']);
    });
  });

  // `Standard` names a new economy once the league list changes; a run before is no hit.
  it('a run recorded before the league epoch is never answered from the cache, one recorded after it is', async () => {
    const s4 = fakeS4();
    s4.release();
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const trade = countingTrade2();
    const now = { ms: NOW_MS };
    const epoch: { ms: number | null } = { ms: null };
    const paid = createPaidAsk({
      ...depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client, now }),
      leagueEpochMs: () => epoch.ms,
    });
    await paid(ask());

    epoch.ms = NOW_MS + HOUR_MS;
    now.ms = NOW_MS + 2 * HOUR_MS;
    expect(await paid(ask())).toMatchObject({ ok: true, value: { cached: false } });
    expect(s4.calls).toHaveLength(2);

    now.ms = NOW_MS + 3 * HOUR_MS;
    expect(await paid(ask())).toMatchObject({ ok: true, value: { cached: true, ageMinutes: 60 } });
    expect(s4.calls).toHaveLength(2);
  });

  it('S16 A16: a run that started before an epoch which moved while it ran is recorded at its start: no later hit', async () => {
    const s4 = fakeS4();
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const now = { ms: NOW_MS };
    const epoch = { ms: 0 };
    const paid = createPaidAsk({
      ...depsOf({
        runPricing: s4.run,
        pricing: store.pricing,
        trade2: countingTrade2().client,
        now,
      }),
      leagueEpochMs: () => epoch.ms,
    });
    const inFlight = paid(ask());
    await expect.poll(() => s4.calls.length).toBe(1);
    epoch.ms = NOW_MS + 60_000;
    now.ms = NOW_MS + 120_000;
    s4.release();
    await inFlight;

    now.ms = NOW_MS + 180_000;
    expect(await paid(ask())).toMatchObject({ ok: true, value: { cached: false } });
    expect(store.rows[0]).toMatchObject({ kind: 'run', ts: NOW_MS });
  });

  it('each run carries every listed own account, read per call', async () => {
    const s4 = fakeS4();
    s4.release();
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const trade = countingTrade2();
    const own: { names: readonly string[] } = { names: ['Me#1', 'Alt#2'] };
    const paid = createPaidAsk({
      ...depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client }),
      ownAccounts: () => own.names,
    });
    await paid(ask());
    own.names = [];
    await paid(ask({ refresh: true }));
    expect(s4.calls.map((call) => call.ownAccounts)).toEqual([['Me#1', 'Alt#2'], []]);
  });

  it('a second ask within 48 h is cached true with spend 0, one run and one replay row, two concurrent asks run S4 once with one runId, and an unwritable store or a cachedAnswer Err is 503 store-unavailable with 0 grants', async () => {
    // Two concurrent asks of one item: one pricing run, one run row, the same answer.
    const s4 = fakeS4();
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const trade = countingTrade2();
    const now = { ms: NOW_MS };
    const paid = createPaidAsk(
      depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client, now }),
    );
    const first = paid(ask());
    const second = paid(ask());
    s4.release();
    const [a, b] = await Promise.all([first, second]);
    expect(s4.calls).toHaveLength(1);
    expect(a).toEqual(b);
    expect(a).toMatchObject({
      ok: true,
      value: { cached: false, ageMinutes: 0, spend: { searches: 2, fetches: 1 } },
    });
    expect(store.rows.map((row) => [row.kind, row.runId, row.rung0Hash])).toEqual([
      ['run', RUN_ID, rung0Hash],
    ]);

    // A re-click 47 h later: cached, spend 0, no second pricing run, one replay row naming the run row.
    now.ms = NOW_MS + 47 * HOUR_MS;
    const again = await paid(ask());
    expect(s4.calls).toHaveLength(1);
    expect(again).toMatchObject({
      ok: true,
      value: { cached: true, ageMinutes: 47 * 60, spend: { searches: 0, fetches: 0 } },
    });
    expect(store.rows.map((row) => [row.kind, row.replayOf, row.runId])).toEqual([
      ['run', null, RUN_ID],
      ['replay', 1, RUN_ID],
    ]);
    expect(store.rows[1]).toMatchObject({ searches: 0, fetches: 0, answer: null });

    // `refresh` reads no cache: a second pricing run.
    const fresh = fakeS4();
    fresh.release();
    const refreshed = createPaidAsk(
      depsOf({ runPricing: fresh.run, pricing: store.pricing, trade2: trade.client }),
    );
    await refreshed(ask({ refresh: true }));
    expect(fresh.calls).toHaveLength(1);

    // Another item's rung 0 does not join this item's flight.
    const other = fakeS4();
    const split = createPaidAsk(
      depsOf({
        runPricing: other.run,
        pricing: memoryStore({ readFails: false, nowMs: NOW_MS }).pricing,
        trade2: trade.client,
      }),
    );
    const one = split(ask());
    const two = split(ask({ rung0Hash: `${rung0Hash}-other` }));
    other.release();
    await Promise.all([one, two]);
    expect(other.calls).toHaveLength(2);

    // health().writable false reaches the pricing run as storeWritable: the real pricing run refuses before any grant.
    const unwritable = memoryStore({ readFails: false, nowMs: NOW_MS });
    const refusedTrade = countingTrade2();
    const refused = await createPaidAsk(
      depsOf({
        runPricing,
        pricing: unwritable.pricing,
        trade2: refusedTrade.client,
        writable: false,
      }),
    )(ask());
    expect(statusOf(refused)).toEqual({
      status: 503,
      body: { ok: false, error: 'the poe2 archive is unavailable', reason: 'store-unavailable' },
    });
    expect(refusedTrade.grants()).toBe(0);
    expect(unwritable.rows.map((row) => [row.kind, row.refusal, row.searches])).toEqual([
      ['refused', 'store-unavailable', 0],
    ]);

    // A cachedAnswer Err is never a miss: 503 store-unavailable, the pricing run not called, 0 grants.
    const broken = memoryStore({ readFails: true, nowMs: NOW_MS });
    const unread = fakeS4();
    unread.release();
    const brokenTrade = countingTrade2();
    const unreadable = await createPaidAsk(
      depsOf({ runPricing: unread.run, pricing: broken.pricing, trade2: brokenTrade.client }),
    )(ask());
    expect(statusOf(unreadable)).toMatchObject({
      status: 503,
      body: { reason: 'store-unavailable' },
    });
    expect(unread.calls).toHaveLength(0);
    expect(brokenTrade.grants()).toBe(0);
  });

  it('a thin anchor run (D-173) is stored with its identical asks and a cached re-ask shows the same asks and similar band', async () => {
    const ring = ringRun();
    const { exalted } = ring.rates;
    if (exalted === undefined) {
      throw new Error('the PoE2 ring run holds an exalted rate');
    }
    const reason = 'too few identical items: other players list 2 with every modifier of yours';
    const info = {
      low: exalted * 8.8,
      high: exalted * 10,
      reason,
      asks: [
        { chaos: exalted * 40, amount: 40, currency: 'exalted' },
        { chaos: exalted * 44, amount: 44, currency: 'exalted' },
      ],
    };
    const thin = parseJson(
      JSON.stringify({
        ...ring,
        status: 'insufficient_data',
        price: null,
        divine: null,
        basis: null,
        band: null,
        info,
        warnings: [reason],
      }),
      PriceRunSchema,
      'PriceRun',
    );
    if (!thin.ok) {
      throw new Error('the thin run does not parse');
    }
    const thinRun: typeof runPricing = async (_input, ctx) =>
      Promise.resolve({ ok: true, value: { ...thin.value, runId: ctx.rng(), league: LEAGUE } });
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const paid = createPaidAsk(
      depsOf({ runPricing: thinRun, pricing: store.pricing, trade2: countingTrade2().client }),
    );
    const first = await paid(ask());
    const again = await paid(ask());
    const shownInfo = { low: 8.8, high: 10, reason, asks: [40, 44] };
    expect(first).toMatchObject({ ok: true, value: { cached: false, shown: { info: shownInfo } } });
    expect(again).toMatchObject({ ok: true, value: { cached: true, shown: { info: shownInfo } } });
    const stored = parseJson(store.rows[0]?.answer ?? '', PriceRunSchema, 'PriceRun');
    expect(stored.ok && stored.value.info).toStrictEqual(thin.value.info);
  });

  it('a paid run refused budget after one search answers its spend with retryAfterSec, and the body is a PriceRefusal (S1 R17, in-game 01.11 D1)', async () => {
    const spend = { searches: 1, fetches: 0 };
    const refusing: typeof runPricing = async () =>
      Promise.resolve({
        ok: false,
        error: { kind: 'budget', error: 'budget', retryAfterMs: 2500, spend, steps: [] },
      });
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const trade = countingTrade2();
    const refused = await createPaidAsk(
      depsOf({ runPricing: refusing, pricing: store.pricing, trade2: trade.client }),
    )(ask({ refresh: true }));
    const answered = statusOf(refused);
    expect(answered).toEqual({
      status: 429,
      body: { ok: false, error: 'budget', reason: 'budget', retryAfterSec: 3, spend },
    });
    expect(PriceRefusalSchema.safeParse(answered.body).success).toBe(true);
  });

  it('a caller gone before its run started is recorded once as hung_up with spend 0, S4 never runs, and a caller still there runs', async () => {
    // The caller hung up before the ask reached its flight: one hung_up row, no pricing run, no grant.
    const s4 = fakeS4();
    s4.release();
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const trade = countingTrade2();
    const paid = createPaidAsk(
      depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client }),
    );
    const left = new AbortController();
    left.abort();
    const gone = await paid(ask({ gone: left.signal }));
    expect(gone).toEqual({ ok: false, error: 'hung-up' });
    expect(s4.calls).toHaveLength(0);
    expect(trade.grants()).toBe(0);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      kind: 'hung_up',
      runId: null,
      league: LEAGUE,
      origin: 'overlay',
      itemText: BELT,
      rung0Hash,
      status: null,
      answer: null,
      answerV: null,
      refusal: null,
      searches: 0,
      fetches: 0,
    });

    // The same item asked by a caller still connected runs the pricing run and records a run, no second hung_up.
    const stayed = await paid(ask());
    expect(stayed.ok).toBe(true);
    expect(s4.calls).toHaveLength(1);
    expect(store.rows.map((row) => row.kind)).toEqual(['hung_up', 'run']);
  });

  describe('S37 R7a: a rates miss waits for the exchange read', () => {
    const noTable = (): NonNullable<Peers['ninja']> => ({ ...ninjaOf(), rateTableOf: () => null });
    const NONE = { ok: false, digestWhy: 'no hour held yet', exchangeWhy: 'not read yet' } as const;
    /** A peer whose read never ends by itself: only the run's signal ends the wait. */
    const waiting = (onStart: () => void): NonNullable<Peers['ratesFallback']> => ({
      ratesOf: () => NONE,
      ratesNow: async (_ask, signal) =>
        new Promise<void>((resolve) => {
          onStart();
          signal.addEventListener('abort', () => {
            resolve();
          });
        }),
    });

    it('(review W4) a paid PoE2 run with no poe.ninja table prices with the trade-exchange table its ratesNow read', async () => {
      const asked: unknown[] = [];
      let read = false;
      const table: RateTable = {
        ...RATES,
        from: { source: 'trade-exchange', downloadedMs: NOW_MS - 1000, bodySha256: 'e'.repeat(64) },
      };
      const seen: string[] = [];
      const run: typeof runPricing = async (_input, ctx) => {
        seen.push(ctx.rates?.from.source ?? 'none');
        return Promise.resolve({
          ok: true,
          value: { ...ringRun(), runId: ctx.rng(), league: LEAGUE },
        });
      };
      const store = memoryStore({ readFails: false, nowMs: NOW_MS });
      const trade = countingTrade2();
      const paid = createPaidAsk({
        ...depsOf({ runPricing: run, pricing: store.pricing, trade2: trade.client }),
        ninja: noTable(),
        ratesFallback: {
          ratesOf: () =>
            read ? { ok: true, table, warning: 'rates from 6 live trade exchange offers' } : NONE,
          ratesNow: async (a) => {
            asked.push([a.league, a.input.game, a.agent]);
            read = true;
            return Promise.resolve();
          },
        },
      });
      const answered = await paid(ask({ refresh: true }));
      expect(answered.ok).toBe(true);
      expect(seen).toEqual(['trade-exchange']);
      expect(asked).toEqual([[LEAGUE, 'poe2', undefined]]);
    });

    it('(review W3) a caller that leaves during the wait is recorded hung_up, a daemon stop refuses stopping, never no-rates', async () => {
      const s4 = fakeS4();
      s4.release();
      const store = memoryStore({ readFails: false, nowMs: NOW_MS });
      const trade = countingTrade2();
      const started = { value: false };
      const stop = new AbortController();
      const paid = createPaidAsk({
        ...depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client }),
        ninja: noTable(),
        ratesFallback: waiting(() => {
          started.value = true;
        }),
        signal: stop.signal,
      });
      const left = new AbortController();
      const leaving = paid(ask({ refresh: true, gone: left.signal }));
      await expect.poll(() => started.value).toBe(true);
      left.abort();
      expect(await leaving).toEqual({ ok: false, error: 'hung-up' });
      expect(store.rows.map((row) => [row.kind, row.refusal, row.searches])).toEqual([
        ['hung_up', 'client-gone', 0],
      ]);
      started.value = false;
      const stopped = paid(ask({ refresh: true }));
      await expect.poll(() => started.value).toBe(true);
      stop.abort();
      const answer = await stopped;
      expect(!answer.ok && answer.error !== 'hung-up' && answer.error.body.reason).toBe('stopping');
      expect(s4.calls).toHaveLength(0);
    });
  });

  it('ownAccounts answering another list on its second read is read once per paid ask, and the cache key and the run ownAccounts are that one list', async () => {
    const s4 = fakeS4();
    s4.release();
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const trade = countingTrade2();
    const lists: readonly (readonly string[])[] = [['A#1'], ['B#2']];
    const reads = { n: 0 };
    const paid = createPaidAsk({
      ...depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client }),
      ownAccounts: () => {
        reads.n += 1;
        return lists[reads.n - 1] ?? [];
      },
    });
    expect((await paid(ask())).ok).toBe(true);
    expect(reads.n).toBe(1);
    expect(s4.calls.map((call) => call.ownAccounts)).toEqual([['A#1']]);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ kind: 'run', ownKey: ownAccountsKey(['A#1']) });
  });

  it('a run row carries the current rules_v and the key of its run, a replay row the asking call, and refused and hung_up rows NULL in both', async () => {
    const s4 = fakeS4();
    s4.release();
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const trade = countingTrade2();
    const deps = {
      ...depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client }),
      ownAccounts: () => ['Me#1'],
    };
    const paid = createPaidAsk(deps);
    await paid(ask());
    await paid(ask());
    const left = new AbortController();
    left.abort();
    await paid(ask({ refresh: true, gone: left.signal }));
    await createPaidAsk({ ...deps, trade2: undefined })(ask({ refresh: true }));
    const key = ownAccountsKey(['Me#1']);
    expect(store.rows.map((row) => [row.kind, row.rulesV, row.ownKey])).toEqual([
      ['run', PRICING_RULES_VERSION, key],
      ['replay', PRICING_RULES_VERSION, key],
      ['hung_up', null, null],
      ['refused', null, null],
    ]);
  });

  it('an ask after a recorded run with another ownAccounts list misses the cache and pays one run', async () => {
    const s4 = fakeS4();
    s4.release();
    const store = memoryStore({ readFails: false, nowMs: NOW_MS });
    const trade = countingTrade2();
    const own: { names: readonly string[] } = { names: ['A#1'] };
    const paid = createPaidAsk({
      ...depsOf({ runPricing: s4.run, pricing: store.pricing, trade2: trade.client }),
      ownAccounts: () => own.names,
    });
    await paid(ask());
    own.names = ['B#2', 'A#1'];
    const second = await paid(ask());
    expect(second.ok && second.value.cached).toBe(false);
    expect(s4.calls).toHaveLength(2);
    expect(store.rows.map((row) => row.kind)).toEqual(['run', 'run']);
    // The same names in another order key the same: a cache hit, no third run.
    own.names = ['A#1', 'B#2'];
    const third = await paid(ask());
    expect(third.ok && third.value.cached).toBe(true);
    expect(s4.calls).toHaveLength(2);
  });
});
