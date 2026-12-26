// @layer module. The market-watch module over a hand-built context (S12b R16, R21): one job through ctx.jobs, the
// /my-market route, the module after shop-watch, and a settings section out of range failing its start.
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  ListingIdSchema,
  NINJA_EXCHANGE_TYPES,
  type Result,
} from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';

import type { OwnListing } from '@exile-workbench/store';
import { createTestStore } from '@exile-workbench/store/testing';
import type { Trade2Client } from '@exile-workbench/trade';
import { createJob, type JobSpec, type M2Job } from '@exile-workbench/workers';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext, DaemonView } from '../../define-module.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { openGameData } from '../../start/game-data.ts';
import { marketWatchModule } from './index.ts';
import { drive, ratesFor, recordedListings } from './market-watch-fakes.ts';
import { heldCurrency, storedPass } from './ninja-pass.testing.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const T0 = 1_793_016_000_000;

const unused = (): never => {
  throw new Error('not used');
};

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 0,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [],
});

const clock = {
  nowMs: () => T0,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0.5,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

const rig = (
  over: (ctx: BaseContext) => Partial<BaseContext> = () => ({}),
): { readonly ctx: BaseContext; readonly specs: JobSpec[] } => {
  const specs: JobSpec[] = [];
  const define = (spec: JobSpec): M2Job => {
    specs.push(spec);
    if (spec.kind === 'child') {
      throw new Error('market-watch defines no child job');
    }
    const engine = createJob(spec, {
      clock: { now: clock.monoMs, setTimer: clock.setTimer },
      wallMs: clock.nowMs,
      rng: clock.random,
    });
    return {
      ...engine,
      stop: async () => {
        engine.stop();
        return Promise.resolve();
      },
    };
  };
  const ctx: BaseContext = {
    name: 'market-watch',
    routes: useZodProvider(fastify()),
    logger: pino({ level: 'silent' }),
    clock,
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
    gameData: { ok: false, error: 'not built' },
    poe2League: () => LEAGUE,
    ownAccounts: () => ['Owner#0001'],
    dataDir: 'ew-test-data',
    binDir: 'ew-test-bin',
    ...testHubParts(),
    settingsFile: testSettingsReader(),
    jobs: { define, state: { get: unused, put: unused } },
    daemon: { view, stop: () => undefined },
    status: { fail: () => undefined, off: () => undefined },
    peers: {
      game: unused,
      recordViolation: unused,
      bankStatus: () => null,
      shopWatch: { account: () => 'Owner#0001', listings: unused, lastBaseline: unused },
    },
  };
  return { ctx: { ...ctx, ...over(ctx) }, specs };
};

// S12b Task 13's recorded pair (the user's listing), archived as a fetch line's result[0].
const PAIR = readFixture(
  'packages/game-data/test/fixtures/poe2/listings/kraken-loop-pearl-ring.fetch.json',
);
const PAIR_ID = ListingIdSchema.parse(/"id":"([0-9a-f]+)"/.exec(PAIR)?.[1] ?? '');
/** The same listing selling `name`, with the members GGG's row of such an item adds. */
const rowOf = (name: string, over: object): string =>
  JSON.stringify({
    id: PAIR_ID,
    listing: {},
    item: {
      typeLine: name,
      baseType: name,
      name: '',
      id: PAIR_ID,
      realm: 'poe2',
      verified: true,
      w: 1,
      h: 1,
      icon: '',
      league: LEAGUE,
      identified: true,
      ilvl: 0,
      ...over,
    },
  });
const archiveLine = (row: string): string =>
  JSON.stringify({ v: 1, kind: 'fetch', body: `{"result":[${row}]}` });
const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));

const mineOf = (): OwnListing => ({
  league: LEAGUE,
  listingId: PAIR_ID,
  account: 'Owner#0001',
  firstSeenMs: T0 - 3_600_000,
  lastSeenMs: T0,
  goneAtMs: null,
  goneKind: null,
  ask: {
    atMs: T0,
    amount: 11,
    currency: 'exalted',
    priceType: '~b/o',
    indexedAtMs: T0,
    archive: { file: 'trade2-fetch/0001.jsonl', offset: 0, length: 1 },
    resultIndex: 0,
  },
});

/** A trade2 client whose searches answer no listing, each call's priority recorded. */
const emptyTrade2 = (seen: string[]): Trade2Client => ({
  search: async (input) => {
    seen.push(input.priority);
    return Promise.resolve({
      ok: true,
      value: { answer: { result: [], total: 0 }, body: input.body, archived: null, recordId: null },
      archived: null,
    });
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
});

const ninjaOf = (): NonNullable<BaseContext['peers']['ninja']> => ({
  view: (league) => ({
    kind: 'missing',
    league,
    reason: 'no-pass',
    fill: 'idle',
    fillWaitMs: null,
    storeReason: null,
  }),
  rateTableOf: () => ratesFor(recordedListings()),
  priceExchange: () => ({
    ok: false,
    error: { reason: 'no-rates', missing: [], text: 'no exchange in this test' },
  }),
  toAgentRates: unused,
  passAgeMs: () => null,
  uniquesAgeMs: () => null,
});

const LINEAGE_ROW = rowOf("Dialla's Desire", {
  frameType: 4,
  frameTypeId: 'Gem',
  support: true,
});
const LOGBOOK_ROW = rowOf('Expedition Logbook', {
  frameType: 0,
  frameTypeId: 'Normal',
  rarity: 'Normal',
  ilvl: 75,
  // Its implicit: without one the copy takes the record's exchange tag and asks no pass.
  implicitMods: [
    {
      description: 'Area contains an Expedition Encounter',
      domain: 'implicit',
      hash: 'stat.implicit.stat_1',
      mods: [{ level: 1, magnitudes: [] }],
    },
  ],
});

describe('market-watch module', () => {
  // One load for the file, read-only to its tests.
  let gameData: Result<GameData, string> = { ok: false, error: 'not loaded' };
  beforeAll(async () => {
    const bundleUrl = await ensureEe2CoreBundle();
    gameData = await openGameData({ dir: GAME_DATA_DIR, bundleUrl }, () => undefined);
  }, 120_000);

  it('register defines one job market-watch-poe2 through ctx.jobs, dependsOn shop-watch, adds GET /my-market, and a bad settings section fails start naming its field', async () => {
    expect(marketWatchModule.dependsOn).toContain('shop-watch');

    const r = rig();
    const started = await marketWatchModule.start(r.ctx, { enabled: true });
    expect(r.specs.map((s) => [s.name, s.kind])).toEqual([['market-watch-poe2', 'in-process']]);
    expect(r.specs[0]?.enabled()).toBe(true);
    await r.ctx.routes.ready();
    expect(r.ctx.routes.hasRoute({ method: 'GET', url: '/my-market' })).toBe(true);
    await started.stop?.();
    await r.ctx.routes.close();

    const bad = rig();
    await expect(marketWatchModule.start(bad.ctx, { cutPercent: 95 })).rejects.toThrow(
      /cutPercent/,
    );
    expect(bad.specs).toEqual([]);
  });

  /**
   * `ticks` ticks of a started module over one own listing with no stored run, each after the last one's deferral: the
   * priorities it searched at, its rows and the deferral it is left with.
   */
  const tickOver = async (row: string, ninja: ReturnType<typeof ninjaOf>, ticks = 1) => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: T0 });
    const at = { ms: T0 };
    const seen: string[] = [];
    const r = rig((base) => ({
      clock: { ...clock, nowMs: () => at.ms },
      store: {
        ...store,
        archive: {
          ...store.archive,
          read: async () => Promise.resolve({ ok: true, value: archiveLine(row) }),
        },
      },
      gameData,
      peers: {
        ...base.peers,
        trade2: emptyTrade2(seen),
        ninja,
        shopWatch: {
          account: () => 'Owner#0001',
          listings: () => ({ ok: true, value: [mineOf()] }),
          lastBaseline: unused,
        },
      },
    }));
    const started = await marketWatchModule.start(r.ctx, {});
    const [spec] = r.specs;
    if (spec === undefined || spec.kind === 'child') {
      throw new Error('no in-process job');
    }
    const deferralNow = () => {
      const view = store.marketWatch.queueView(LEAGUE);
      return view.ok ? view.value.deferral(PAIR_ID) : null;
    };
    for (let n = 0; n < ticks; n += 1) {
      at.ms = Math.max(at.ms, deferralNow()?.deferredUntil ?? 0);
      await drive(mono, spec.tick(new AbortController().signal));
    }
    const deferral = deferralNow();
    const view = store.marketWatch.queueView(LEAGUE);
    const runs = view.ok ? view.value.runs(PAIR_ID) : [];
    const rows = store.pricing.checksByIds(runs.map((run) => run.checkId));
    await started.stop?.();
    await r.ctx.routes.close();
    await drive(mono, store.close());
    return {
      seen,
      deferral: deferral === null ? null : [deferral.reason, deferral.misses],
      rows: rows.ok
        ? rows.value.map((stored) => [stored.kind, stored.status, stored.refusal])
        : null,
    };
  };

  it("E-S12b-6: a started module's tick prices a listing with no stored run from its archived trade2 row through game data's buildListingInput, at background", async () => {
    const { seen, rows } = await tickOver(PAIR, ninjaOf());
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(['background']));
    expect(rows).toEqual([['run', 'no-market', null]]);
  });

  // D18 (13.12.2026): none of them has an exchange record, the pass line alone makes it an item of the exchange.
  it.each([
    { name: "Dialla's Desire", row: LINEAGE_ROW },
    {
      name: 'Ancient Rune of Blades',
      row: rowOf('Ancient Rune of Blades', { frameType: 5, frameTypeId: 'Currency' }),
    },
    { name: 'Expedition Logbook', row: LOGBOOK_ROW },
  ])(
    'a listed $name with a line in the newest pass is an item of the currency exchange, with no search',
    async ({ name, row }) => {
      expect(await tickOver(row, storedPass(T0, { names: [name] }))).toMatchObject({
        seen: [],
        rows: [['refused', null, 'exchange-kind']],
      });
    },
  );

  it('a listed soul core with a thin line is searched, a lineage gem with one is an item of the exchange', async () => {
    const soulCore = rowOf('Soul Core of Vizoma', { frameType: 5, frameTypeId: 'Currency' });
    const thin = storedPass(T0, { thinNames: ['Soul Core of Vizoma', "Dialla's Desire"] });
    expect((await tickOver(soulCore, thin)).rows).toEqual([['run', 'no-market', null]]);
    expect((await tickOver(LINEAGE_ROW, thin)).rows).toEqual([['refused', null, 'exchange-kind']]);
  });

  // S19 D18 (14.12.2026): a row would hold the listing 48 h on what the pass could not say.
  it.each([
    { name: 'a lineage gem', row: LINEAGE_ROW },
    { name: 'a logbook', row: LOGBOOK_ROW },
  ])(
    '$name is deferred with no row and no search while the first pass downloads and while the newest one lacks a type',
    async ({ row }) => {
      const waits = { seen: [], rows: [], deferral: ['pass-incomplete', 1] };
      expect(await tickOver(row, heldCurrency(T0))).toEqual(waits);
      const types = NINJA_EXCHANGE_TYPES.filter((type) => type !== 'Fragments');
      expect(await tickOver(row, storedPass(T0, { types }))).toEqual(waits);
    },
  );

  it('a type missing from the third pass in a row is waited for no longer: the gem is searched and the logbook refused, each with its row', async () => {
    const types = NINJA_EXCHANGE_TYPES.filter((type) => type !== 'Expedition');
    const everLacking = storedPass(T0, { types });
    expect(await tickOver(LOGBOOK_ROW, everLacking, 2)).toMatchObject({
      rows: [],
      deferral: ['pass-incomplete', 2],
    });
    expect((await tickOver(LOGBOOK_ROW, everLacking, 3)).rows).toEqual([
      ['refused', null, 'not-ported'],
    ]);
    expect((await tickOver(LINEAGE_ROW, everLacking, 3)).rows).toEqual([
      ['run', 'no-market', null],
    ]);
  });

  it('register adds GET /hub/data/my-market/items and the my-market screen', async () => {
    const r = rig();
    const started = await marketWatchModule.start(r.ctx, {});
    await r.ctx.routes.ready();
    expect(r.ctx.routes.hasRoute({ method: 'GET', url: '/hub/data/my-market/items' })).toBe(true);
    expect(r.ctx.hub.screens()).toEqual([
      {
        id: 'my-market',
        section: 'sell',
        title: 'My market',
        games: ['poe1', 'poe2'],
        noData: {},
        module: 'test',
      },
    ]);
    await started.stop?.();
    await r.ctx.routes.close();
  });
});
