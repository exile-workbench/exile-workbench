// Test doubles (release-day rehearsal): the ninja module's peer over a test store's stored passes, a stored pass row, a bulk-exchange
// answer, a scripted trade market and a drive that turns both the store's fake clock and Fastify's real macrotasks.
import {
  CurrencyIdSchema,
  ListingIdSchema,
  NINJA_EXCHANGE_TYPES,
  NinjaPriceTableSchema,
  parseJson,
  PRICE_PROGRESS_KIND,
  PriceAnswerSchema,
  QueryIdSchema,
  Trade2ExchangeAnswerSchema,
  type CurrencyId,
  type Game,
  type JsonObject,
  type LeagueId,
  type NinjaPriceTable,
  type PriceAnswer,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import {
  buildNinjaView,
  exchangeRateOf,
  fallbackRatesOf,
  priceExchange,
  rateTableOf,
  toAgentRates,
  type FallbackHeld,
} from '@exile-workbench/pricing';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { Trade2Client, TradeClientOf } from '@exile-workbench/trade';
import { afterEach, vi } from 'vitest';
import type { BaseContext, Peers } from '../../define-module.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { basePeers, storeWith, testModuleContext } from '../../module-context.testing.ts';
import { countingTrade2, health } from './ask-testing.ts';
import { priceModule } from './index.ts';
import { NOW_MS } from './recorded-market.testing.ts';

const MINUTE_MS = 60_000;

type ViewInput = Parameters<typeof buildNinjaView>[0];

const unused = (): never => {
  throw new Error('not used');
};

/** What the rehearsal's world holds: the configured league, the fallback's reads and the market. */
export type World = {
  league: LeagueId;
  held: FallbackHeld;
  /** The listings every search of the next check finds, cheapest first. */
  market: readonly { readonly amount: number; readonly currency: CurrencyId }[];
  /** The first pass under way: its Currency answer held, or its download awaited; absent = none under way. */
  firstPass?: { readonly held: PassInsert } | { readonly waitMs: number };
};

type PassInsert = Parameters<NinjaStore['insertPass']>[0];

/** Six bulk-exchange listings, each `pay` of `have` for one `want`: one answer the exchange rung reads. */
const exchangeAnswer = (have: CurrencyId, want: CurrencyId, pay: number) =>
  Trade2ExchangeAnswerSchema.parse({
    id: 'Q1',
    result: Object.fromEntries(
      [0, 1, 2, 3, 4, 5].map((i) => [
        `e${String(i)}`,
        {
          id: `e${String(i)}`,
          item: null,
          listing: {
            offers: [
              {
                exchange: { currency: have, amount: pay },
                item: { currency: want, amount: 1, stock: 20, id: `i${String(i)}` },
              },
            ],
          },
        },
      ]),
    ),
  });

/** A stored poe.ninja pass row of a league, built as `ninja-job.test.ts` builds one, its Currency body named by `sha`. */
export const passRow = (
  league: LeagueId,
  o: {
    readonly at: number;
    readonly divineChaos: number;
    readonly exaltedPerDivine: number;
    readonly sha: string;
    /** The exchange lines by name, none when absent. */
    readonly lines?: NinjaPriceTable['lines'];
    /** The types the pass read, every one when absent. */
    readonly readTypes?: NinjaPriceTable['readTypes'];
  },
): PassInsert => {
  const exaltedChaos = o.divineChaos / o.exaltedPerDivine;
  return {
    league,
    ts: o.at,
    first_download_ms: o.at,
    currency_sha256: o.sha,
    divine_chaos: o.divineChaos,
    exalted_per_divine: o.exaltedPerDivine,
    types: '[]',
    missing: '[]',
    parts: '{}',
    prices_v: 1,
    prices: JSON.stringify(
      NinjaPriceTableSchema.parse({
        v: 1,
        divineChaos: o.divineChaos,
        exaltedPerDivine: o.exaltedPerDivine,
        exaltedChaos,
        byTradeId: { chaos: 1, divine: o.divineChaos, exalted: exaltedChaos },
        lines: o.lines ?? {},
        readTypes: o.readTypes ?? [...NINJA_EXCHANGE_TYPES],
        currencySha256: o.sha,
      }),
    ),
    payload: '{}',
  };
};

/** A row's prices parsed once, null when they do not read. */
const tableOf = (row: Pick<NinjaPassRow, 'prices'>): NinjaPriceTable | null => {
  const prices = parseJson(row.prices, NinjaPriceTableSchema, 'NinjaPriceTable');
  return prices.ok ? prices.value : null;
};

/** A stored row as the view reads it. */
const storedPassOf = (row: NinjaPassRow) => ({
  id: row.id,
  firstDownloadMs: row.first_download_ms,
  table: tableOf(row),
});

/** The first pass under way as the ninja job hands it to the view: no Currency yet = a fill, Currency joined = held. */
const firstPassOf = ({ firstPass }: World): Pick<ViewInput, 'fill' | 'heldCurrency'> => {
  if (firstPass !== undefined && 'waitMs' in firstPass) {
    return { heldCurrency: null, fill: { state: 'under-way', waitMs: firstPass.waitMs } };
  }
  const table = firstPass === undefined ? null : tableOf(firstPass.held);
  const heldCurrency =
    firstPass === undefined || table === null
      ? null
      : { downloadedMs: firstPass.held.first_download_ms, table };
  return { heldCurrency, fill: { state: 'idle', waitMs: null } };
};

/**
 * The ninja module's peer over the store: each view reads the league's newest stored pass (per league, as the ninja runtime does)
 * and builds the view; the rate table is pricing's own `rateTableOf`.
 */
const ninjaPeer = (
  store: Pick<TestStore['store'], 'ninja'>,
  world: World,
  wallMs: () => number,
): NonNullable<Peers['ninja']> => ({
  view: (league) => {
    const read = league === null ? null : store.ninja.newest(league, 1);
    const row = read?.ok === true ? read.value[0] : undefined;
    return buildNinjaView({
      league,
      newestRow: row === undefined ? null : storedPassOf(row),
      ...firstPassOf(world),
      enabled: true,
      storeReason: read?.ok === false ? read.error.detail : null,
      wallMs: wallMs(),
    });
  },
  rateTableOf,
  priceExchange,
  toAgentRates,
  passAgeMs: () => null,
  uniquesAgeMs: () => null,
});

/** The market as a trade client: every search finds the world's listings, a fetch answers them. */
const marketClient = (world: World, wallMs: () => number, sent: string[]): Trade2Client => {
  const listingOf = (i: number): Trade2Listing | null => {
    const ask = world.market[i];
    return ask === undefined
      ? null
      : {
          id: ListingIdSchema.parse(`${'c'.repeat(60)}${String(1000 + i)}`),
          listing: {
            indexed: new Date(wallMs() - MINUTE_MS).toISOString(),
            price: { type: '~price', amount: ask.amount, currency: ask.currency },
            account: { name: `seller${String(i)}` },
          },
          item: {},
        };
  };
  return {
    ...countingTrade2().client,
    search: async ({ body }) => {
      sent.push(body);
      const ids = world.market.map((_, i) => listingOf(i)?.id ?? unused());
      return Promise.resolve({
        ok: true,
        value: {
          answer: {
            id: QueryIdSchema.parse(`q${String(sent.length)}`),
            result: ids,
            total: ids.length,
          },
          body,
          archived: null,
          recordId: null,
        },
        archived: null,
      });
    },
    fetch: async ({ ids }) => {
      const listings = world.market.flatMap((_, i) => {
        const listing = listingOf(i);
        return listing !== null && ids.includes(listing.id) ? [listing] : [];
      });
      return Promise.resolve({
        ok: true,
        value: {
          listings,
          missing: [],
          unasked: [],
          complete: true,
          error: null,
          warnings: [],
          archived: listings.map((_, index) => ({ ref: null, index })),
        },
        archived: null,
      });
    },
  };
};

/**
 * Settles `pending` while turning the store's fake monotonic clock: Fastify's inject runs on real macrotasks, so the
 * writer's commit can only be driven between them (`vi.waitFor` polls on its own timers).
 */
const driveStore = async <T>(
  mono: Pick<TestStore['mono'], 'advanceAsync'>,
  pending: Promise<T>,
): Promise<T> => {
  const state = { done: false };
  const watched = pending.finally(() => {
    state.done = true;
  });
  await vi.waitFor(
    async () => {
      await mono.advanceAsync(0);
      if (!state.done) {
        throw new Error('the store write is still pending');
      }
    },
    { timeout: 4000, interval: 1 },
  );
  return watched;
};

type AskRow = Parameters<BaseContext['store']['pricing']['recordAsk']>[0];

/** The price module's store over a temp one: every recorded ask is kept in `rows` too. */
const recordingStore = (real: TestStore['store'], rows: AskRow[]): BaseContext['store'] => ({
  ...storeWith({
    append: unused,
    appendAnswer: unused,
    appendLine: unused,
    writable: unused,
    read: unused,
  }),
  pricing: {
    ...real.pricing,
    recordAsk: async (row) => {
      rows.push(row);
      return real.pricing.recordAsk(row);
    },
  },
  health: health({ writable: true, nowMs: NOW_MS }),
});

/** The module's context over a temp store (its real cache query) and the ninja module's peer over that store's stored passes. */
const contextOf = (world: World, data: GameData) => {
  const sent: string[] = [];
  const rows: AskRow[] = [];
  const frames: JsonObject[] = [];
  const { store: real, wall, mono } = createTestStore({ folders: migrationFolders(), now: NOW_MS });
  const wallMs = (): number => wall.nowMs();
  const store = recordingStore(real, rows);
  const trade2 = marketClient(world, wallMs, sent);
  const clients: { readonly [G in Game]: TradeClientOf<G> | undefined } = {
    poe1: undefined,
    poe2: trade2,
  };
  const hub = testHubParts('price');
  const telemetry = (kind: string, frame: JsonObject): void => {
    if (kind === PRICE_PROGRESS_KIND) {
      frames.push(frame);
    }
  };
  const ctx = testModuleContext('price', {
    ...hub,
    bus: { ...hub.bus, telemetry },
    status: { fail: () => undefined, off: () => undefined },
    leagueOf: (game) => (game === 'poe2' ? world.league : null),
    poe2League: () => world.league,
    clock: {
      nowMs: wallMs,
      monoMs: () => mono.monoMs(),
      sleep: async () => Promise.resolve(),
      setTimer: () => () => undefined,
      random: () => 0,
      runId: () => '0'.repeat(32),
    },
    gameData: { ok: true, value: data },
    gameDataOf: () => ({ ok: true, value: data }),
    store,
    storeFor: () => ({ ok: true, value: store }),
    peers: {
      ...basePeers(),
      trade2,
      tradeFor: (game) => clients[game],
      ninja: ninjaPeer(real, world, wallMs),
      ratesFallback: {
        ratesOf: (league) => fallbackRatesOf(world.held, league, wallMs()),
        ratesNow: async () => Promise.resolve(),
      },
    },
  });
  return { ctx, real, wall, mono, sent, rows, frames };
};

/** The price module started over `contextOf`; `stops` gets what the test closes after itself. */
const releaseDayRig = async (stops: (() => Promise<void>)[], world: World, data: GameData) => {
  const { ctx, real, wall, mono, sent, rows, frames } = contextOf(world, data);
  stops.push(async () => real.close());
  const started = await priceModule.start(ctx, {});
  await ctx.routes.ready();
  stops.push(
    async () => started.stop?.(),
    async () => ctx.routes.close(),
  );
  const price = async (itemText = 'Rarity: Rare') => {
    const answer = await driveStore(
      mono,
      ctx.routes.inject({
        method: 'POST',
        url: '/price',
        headers: { 'content-type': 'application/json', 'x-ew-ask': 'a'.repeat(16) },
        payload: JSON.stringify({ game: 'poe2', itemText, unit: 'exalted' }),
      }),
    );
    return { status: answer.statusCode, body: answer.body };
  };
  const storePass = async (row: ReturnType<typeof passRow>): Promise<void> => {
    const inserted = await driveStore(mono, real.ninja.insertPass(row));
    if (!inserted.ok) {
      throw new Error('the pass was not stored');
    }
  };
  const drive = async <T>(pending: Promise<T>): Promise<T> => driveStore(mono, pending);
  return {
    sent,
    price,
    storePass,
    wall,
    rows,
    frames,
    /** The same copy asked at the agent's door, in the world's league. */
    askAgent: async (itemText: string) => {
      const ask = started.provides?.agentPrice;
      if (ask === undefined) {
        throw new Error('the price module provides no agentPrice');
      }
      const form = { kind: 'itemText', itemText } as const;
      const asked = { game: 'poe2', league: world.league, form, maxAgeMinutes: 60 } as const;
      return drive(ask({ ...asked, excludeListingIds: [] }, new AbortController().signal));
    },
  };
};

/** Starts a rig per call; each test's rigs are closed after it, the newest first. */
export const releaseDayRigs = () => {
  const stops: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const stop of stops.splice(0).toReversed()) {
      await stop();
    }
  });
  return async (world: World, data: GameData) => releaseDayRig(stops, world, data);
};

/** A 200 body as the contract's PriceAnswer. */
export const answerOf = (body: string): PriceAnswer => {
  const parsed = parseJson(body, PriceAnswerSchema, 'PriceAnswer');
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.error.issues));
  }
  return parsed.value;
};

const cur = (id: string): CurrencyId => CurrencyIdSchema.parse(id);

/** Six asks of 8 to 12 exalted: a market that prices. */
export const sixAsks = (): World['market'] =>
  [8, 9, 10, 10, 11, 12].map((amount) => ({ amount, currency: cur('exalted') }));

/** The exchange rung's read of a first hour: 2 exalted per divine, 50 chaos per exalted (the old league's 1 and 400 far away). */
export const wildExchange = (league: LeagueId, downloadedMs: number): FallbackHeld => {
  const answers = [
    exchangeAnswer(cur('exalted'), cur('divine'), 2),
    exchangeAnswer(cur('chaos'), cur('exalted'), 50),
  ] as const;
  return {
    digest: null,
    exchange: {
      kind: 'read',
      league,
      downloadedMs,
      bodySha256: 'd'.repeat(64),
      exaltedPerDivine: exchangeRateOf(answers[0], { want: cur('divine'), have: cur('exalted') }),
      chaosPerExalted: exchangeRateOf(answers[1], { want: cur('exalted'), have: cur('chaos') }),
    },
  };
};

/** The new league priced off the first exchange quotes, its market full. */
export const firstHourWorld = (league: LeagueId): World => ({
  league,
  held: wildExchange(league, NOW_MS - MINUTE_MS),
  market: sixAsks(),
});
