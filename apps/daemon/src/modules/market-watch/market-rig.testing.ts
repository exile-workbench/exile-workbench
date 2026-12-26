// Test rig (S28 Task 8): the registered market-watch module over a real store per game, a counting trade client and a hand-built
// shop per game, the PoE1 fetch page of the shared fixture and the stored PoE1 pass.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  ListingIdSchema,
  CurrencyIdSchema,
  itemHash,
  parseJson,
  PRICE_RUN_VERSION,
  QueryIdSchema,
  Trade2FetchAnswerSchema,
  type Game,
  type PriceRun,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { rulesVersionOf, type PricingInput } from '@exile-workbench/pricing';
import type { OwnListing, ShopWatchPeer } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { Trade2Client } from '@exile-workbench/trade';
import { createJob, type InProcessSpec, type TickOutcome } from '@exile-workbench/workers';
import { z } from 'zod';
import { ladderInput } from '../../ladder-ask.testing.ts';
import type { BaseContext } from '../../define-module.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { poe1PassOf } from '../../poe1-pass.testing.ts';
import { marketWatchModule } from './index.ts';
import { drive, sourceRun } from './market-watch-fakes.ts';

export const LEAGUES = {
  poe1: LeagueIdSchema.parse('Mercenaries'),
  poe2: LeagueIdSchema.parse('Fate of the Vaal'),
} as const;
/** The still clock's wall time (module-context.testing.ts). */
export const NOW = 1_800_000_000_000;
/** The own listing's id. */
export const mine = (): OwnListing['listingId'] => ListingIdSchema.parse('a'.repeat(64));

const unused = (): never => {
  throw new Error('not used');
};

/** The own listing of `game`, its ask in `currency` at `amount`. */
export const ownListing = (game: Game, amount = 400): OwnListing => ({
  league: LEAGUES[game],
  listingId: mine(),
  account: 'Seller1#0001',
  firstSeenMs: NOW - 3_600_000,
  lastSeenMs: NOW,
  goneAtMs: null,
  goneKind: null,
  ask: {
    atMs: NOW,
    amount,
    currency: 'chaos',
    priceType: '~b/o',
    indexedAtMs: NOW,
    archive: { file: `${game}-fetch.jsonl`, offset: 0, length: 1 },
    resultIndex: 0,
  },
});

const opalRing = (): PricingInput =>
  ladderInput({
    ...{ game: 'poe1', league: LEAGUES.poe1 },
    worn: { category: 'Ring', itemClass: 'Rings', baseType: 'Opal Ring' },
    stats: ['explicit.stat_3299347043', 'explicit.stat_3372524247'].map((id, n) => ({
      tradeIds: [id],
      text: `text of ${id}`,
      statRef: n === 0 ? '+# to maximum Life' : '+#% to Fire Resistance',
      tag: 'explicit',
      roll: { min: 60, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
      option: null,
      sourceTiers: [null],
      hidden: false,
      disabled: false,
    })),
  });
/** A rare ring with two sendable stats, as PoE1's listing input would answer it. */
export const poe1Input = (): PricingInput => {
  const ring = opalRing();
  return {
    ...ring,
    filters: {
      ...ring.filters,
      searchExact: { ...ring.filters.searchExact, baseType: 'Opal Ring' },
    },
    trade: { collapse: 'app', currency: null, listed: null },
  };
};

/** PoE1 game data whose inputs all refuse not-ported. */
export const notPorted: GameData = {
  buildInput: () => ({ ok: false, error: { reason: 'not-ported', error: 'unused' } }),
  buildListingInput: () => ({ ok: false, error: { reason: 'not-ported', error: 'no port' } }),
  tradeTagToRefName: () => new Map(),
  tierTable: () => null,
  pseudoTables: () => null,
} as const;

/** The PoE1 fetch fixture's first listing as `n` fresh strangers asking `low`, `low` + `step`, ... chaos. */
export const poe1Page = (low: number, step: number, n = 20): readonly Trade2Listing[] => {
  const tape = parseJson(
    readFixture('packages/contracts/fixtures/trade/poe1-fetch.json'),
    z.object({ body: z.string() }),
    'poe1-fetch.json',
  );
  const body = tape.ok
    ? parseJson(tape.value.body, Trade2FetchAnswerSchema, 'Trade2FetchAnswer')
    : null;
  const first = body?.ok === true ? body.value.result[0] : null;
  if (first === null || first === undefined) {
    throw new Error('poe1-fetch.json holds no listing');
  }
  return Array.from({ length: n }, (_, i) => ({
    ...first,
    id: ListingIdSchema.parse(`b${String(i).padStart(3, '0')}`.padEnd(64, '0')),
    listing: {
      ...first.listing,
      indexed: new Date(NOW).toISOString(),
      account: { name: `Stranger${String(i)}#0001` },
      price: {
        type: '~b/o',
        amount: low + i * step,
        currency: CurrencyIdSchema.parse('chaos'),
      },
    },
  }));
};

type Sent = { readonly kind: string; readonly priority: string; readonly origin: string };

/** A trade client answering `page` to each search, every call recorded. */
export const clientOf = (sent: Sent[], page: readonly Trade2Listing[]) => {
  const search: Trade2Client['search'] = async (input) => {
    sent.push({ kind: 'search', priority: input.priority, origin: input.origin });
    return Promise.resolve({
      ok: true,
      value: {
        answer: {
          ...(page.length === 0 ? {} : { id: QueryIdSchema.parse('q1') }),
          result: page.map((l) => l.id),
          total: page.length,
        },
        body: input.body,
        archived: null,
        recordId: null,
      },
      archived: null,
    });
  };
  const fetch: Trade2Client['fetch'] = async (input) => {
    sent.push({ kind: 'fetch', priority: input.priority, origin: input.origin });
    return Promise.resolve({
      ok: true,
      value: {
        listings: page.filter((l) => input.ids.some((id) => id === l.id)),
        missing: [],
        unasked: [],
        complete: true,
        error: null,
        warnings: [],
        archived: [],
      },
      archived: null,
    });
  };
  return {
    search,
    fetch,
    exchange: unused,
    leagues: unused,
    tradeData: unused,
    status: unused,
    sessionSaved: unused,
    ownShopSearch: unused,
    history: unused,
    account: unused,
    stashTabs: unused,
  };
};

const shopOf = (game: Game, amount: number): ShopWatchPeer => ({
  account: () => 'Seller1#0001',
  listings: () => ({ ok: true, value: [ownListing(game, amount)] }),
  lastBaseline: unused,
});

const jobsInto = (specs: InProcessSpec[]): BaseContext['jobs'] => ({
  define: (spec) => {
    if (spec.kind === 'child') {
      throw new Error('market-watch defines no child job');
    }
    specs.push(spec);
    return {
      ...createJob(spec, {
        clock: { now: () => 0, setTimer: () => () => undefined },
        wallMs: () => NOW,
        rng: () => 0.5,
      }),
      stop: async () => Promise.resolve(),
    };
  },
  state: { get: unused, put: unused },
});

export type MarketRig = {
  readonly stores: Readonly<Record<Game, TestStore>>;
  /** The stores as the module holds them. */
  readonly wrapped: Readonly<Record<Game, TestStore['store']>>;
  /** Every price_checks row the module recorded. */
  readonly written: readonly Written[];
  /** Every trade call of either game's client, in order. */
  readonly sent: readonly Sent[];
  readonly specs: readonly InProcessSpec[];
  /** The context the module started on, its defined jobs in `specs`. */
  readonly ctx: BaseContext;
  readonly started: Awaited<ReturnType<typeof marketWatchModule.start>>;
  readonly tick: (job: string) => Promise<TickOutcome>;
};

type Written = { readonly game: Game; readonly kind: string; readonly origin: string };

/** A game's store, each row it records noted, its archive reads answered by the planted line (the memory archive holds no PoE1 record). */
const storeOf = (
  test: TestStore,
  o: { readonly game: Game; readonly written: Written[]; readonly line: string | undefined },
): TestStore['store'] => {
  const { store } = test;
  const { line } = o;
  return {
    ...store,
    pricing: {
      ...store.pricing,
      recordMarketWatchRun: async (rec, tail) => {
        o.written.push({ game: o.game, kind: rec.kind, origin: rec.origin });
        return store.pricing.recordMarketWatchRun(rec, tail);
      },
    },
    ...(line === undefined
      ? {}
      : {
          archive: {
            ...store.archive,
            read: async () => Promise.resolve({ ok: true as const, value: line }),
          },
        }),
  };
};

const openStores = (opened: TestStore[]): MarketRig['stores'] => {
  const stores = {
    poe1: createTestStore({ folders: migrationFolders(), now: NOW }),
    poe2: createTestStore({ folders: migrationFolders(), now: NOW }),
  };
  opened.push(stores.poe1, stores.poe2);
  return stores;
};

const runTick = async (spec: InProcessSpec | undefined, test: TestStore): Promise<TickOutcome> => {
  if (spec === undefined) {
    throw new Error('no such job');
  }
  return drive(test.mono, spec.tick(new AbortController().signal));
};

export const marketRig = async (
  opened: TestStore[],
  o: {
    readonly settings: unknown;
    readonly page?: readonly Trade2Listing[];
    readonly ask?: number;
    /** The age of the stored PoE1 pass, absent = downloaded now. */
    readonly passAgeMs?: number;
    readonly parts?: Partial<BaseContext>;
    readonly peers?: Partial<BaseContext['peers']>;
    /** Per game, the archived fetch line its own listing points at. */
    readonly lines?: Readonly<Record<Game, string>>;
  },
): Promise<MarketRig> => {
  const stores = openStores(opened);
  const written: Written[] = [];
  const wrapped = {
    poe1: storeOf(stores.poe1, { game: 'poe1', written, line: o.lines?.poe1 }),
    poe2: storeOf(stores.poe2, { game: 'poe2', written, line: o.lines?.poe2 }),
  };
  const sent: Sent[] = [];
  const client = clientOf(sent, o.page ?? []);
  const pass = poe1PassOf(LEAGUES.poe1, NOW - (o.passAgeMs ?? 0));
  const shops = { poe1: shopOf('poe1', o.ask ?? 400), poe2: shopOf('poe2', o.ask ?? 400) };
  const specs: InProcessSpec[] = [];
  const peers: BaseContext['peers'] = {
    ...basePeers(),
    trade2: client,
    tradeFor: () => client,
    shopWatch: shops.poe2,
    shopWatchFor: (game) => shops[game],
    ninjaPoe1: {
      latest: (league) => (league === LEAGUES.poe1 ? pass : null),
      priors: () => [],
      asked: (league) => (league === LEAGUES.poe1 ? pass : null),
      passAgeMs: () => 0,
    },
  };
  Object.defineProperties(peers, Object.getOwnPropertyDescriptors(o.peers ?? {}));
  const ctx = testModuleContext('market-watch', {
    store: wrapped.poe2,
    storeFor: (game) => ({ ok: true, value: wrapped[game] }),
    poe2League: () => LEAGUES.poe2,
    leagueOf: (game) => LEAGUES[game],
    peers,
    jobs: jobsInto(specs),
    ...o.parts,
  });
  const started = await marketWatchModule.start(ctx, o.settings);
  return {
    stores,
    wrapped,
    written,
    sent,
    ...{ specs, ctx, started },
    tick: async (name) =>
      runTick(
        specs.find((s) => s.name === name),
        stores.poe1,
      ),
  };
};

/** A PoE1 source run of `body`, priced 72 h ago off its band. */
const poe1Source = (body: string): PriceRun => ({
  ...sourceRun([]),
  game: 'poe1',
  league: LEAGUES.poe1,
  queryBody: body,
});

/** Plants the own listing's newest run (kind run, a cold start) of `game`'s store, `ageMs` old. */
export const plantSource = async (
  test: TestStore,
  o: { readonly body: string; readonly ageMs: number },
): Promise<void> => {
  const run = poe1Source(o.body);
  const { store, mono } = test;
  const written = await drive(
    mono,
    store.pricing.recordMarketWatchRun(
      {
        kind: 'run',
        ts: NOW - o.ageMs,
        runId: run.runId,
        replayOf: null,
        league: LEAGUES.poe1,
        origin: 'market-watch-poe1',
        itemHash: itemHash('{"item":1}'),
        itemText: '{"item":1}',
        rung0Hash: 'rung0-mine',
        category: 'ring',
        status: run.status,
        answer: JSON.stringify(run),
        answerV: PRICE_RUN_VERSION,
        refusal: null,
        searches: 2,
        fetches: 3,
        rulesV: rulesVersionOf('poe1'),
        ownKey: 'planted',
      },
      store.marketWatch.passTail({
        run: {
          ts: NOW - o.ageMs,
          league: LEAGUES.poe1,
          listingId: mine(),
          kind: 'cold-start',
          status: run.status,
          verdict: 'ok',
        },
        vanish: null,
      }),
    ),
  );
  if (!written.ok) {
    throw new Error('the source run was not planted');
  }
};

/** The own listing's price_checks rows in a store's `league`, newest first. */
export const rowsOf = (test: TestStore, game: Game) => {
  const view = test.store.marketWatch.queueView(LEAGUES[game]);
  const runs = view.ok ? view.value.runs(mine()) : [];
  const rows = test.store.pricing.checksByIds(runs.map((r) => r.checkId));
  const byId = new Map(rows.ok ? rows.value.map((row) => [row.id, row]) : []);
  return runs.map((run) => ({ run, row: byId.get(run.checkId) }));
};
