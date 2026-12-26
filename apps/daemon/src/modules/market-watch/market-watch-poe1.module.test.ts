// @layer module. S28 R4, R4a, R9, R10, AC5, AC9, AC10: the registered market-watch-poe1 job over a real store per game, the shared PoE1
// fetch fixture and the stored PoE1 pass.
import { fileURLToPath } from 'node:url';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson, PriceRunSchema, type Result } from '@exile-workbench/contracts';
import type { GameData } from '@exile-workbench/game-data';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import {
  buildQuery,
  runPricing,
  type Poe1RequestBuilder,
  type PricingInput,
} from '@exile-workbench/pricing';
import type { TestStore } from '@exile-workbench/store/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { StoredDense } from '../../define-module.ts';
import { basePeers } from '../../module-context.testing.ts';
import { poe1PassOf } from '../../poe1-pass.testing.ts';
import { poe1MarketOf } from '../../poe1-run-parts.ts';
import { loadPoe1GameData } from '../../start/game-data.ts';
import { coldStart } from './cold-start.ts';
import {
  clientOf,
  LEAGUES,
  marketRig,
  type MarketRig,
  mine,
  NOW,
  ownListing,
  plantSource,
  poe1Input,
  poe1Page,
  rowsOf,
} from './market-rig.testing.ts';
import { drive } from './market-watch-fakes.ts';
import { marketWatchPorts } from './store-adapter.ts';
import { MARKET_WATCH_ORIGIN_POE1, tradeDeps } from './trade-deps.ts';

const JOB = 'market-watch-poe1';
const GAME_DATA_DIR = fileURLToPath(new URL('../../../../../packages/game-data/', import.meta.url));
const LISTINGS = 'packages/game-data/test/fixtures/poe1/listings';
const DAY_MS = 86_400_000;
const POE1_ON = { poe1Enabled: true } as const;
const REPRICE_WINDOW = 172_800_000;
const BODY =
  '{"query":{"status":{"option":"securable"},"type":"Opal Ring"},"sort":{"price":"asc"}}';

const pricedOf = (answer: string | null | undefined) => {
  const run = parseJson(answer ?? '', PriceRunSchema, 'PriceRun');
  return run.ok
    ? {
        game: run.value.game,
        league: run.value.league,
        status: run.value.status,
        unit: run.value.price?.currency,
        rates: Object.keys(run.value.rates),
        steps: run.value.steps.map((s) => s.kind),
      }
    : null;
};

/** One cold start of the PoE1 listing over an injected PoE1 input and `pass`, what it asked and sent kept. */
const coldRun = async (r: MarketRig, pass: StoredDense, priced: PricingInput = poe1Input()) => {
  const { mono } = r.stores.poe1;
  const store = r.wrapped.poe1;
  const sent: Parameters<typeof clientOf>[0] = [];
  const asked: string[] = [];
  const contexts: Parameters<typeof runPricing>[1][] = [];
  const request: Poe1RequestBuilder = (input, active) => {
    asked.push(input.game);
    return buildQuery(input, active);
  };
  const line = JSON.stringify({
    v: 1,
    kind: 'fetch',
    body: JSON.stringify({
      result: [{ id: mine(), listing: {}, item: { typeLine: 'Opal Ring' } }],
    }),
  });
  const market = poe1MarketOf({
    clock: {
      nowMs: () => NOW,
      monoMs: () => 0,
      sleep: async () => Promise.resolve(),
      setTimer: () => () => undefined,
      random: () => 0,
      runId: () => '0'.repeat(32),
    },
    peers: {
      ...basePeers(),
      ninjaPoe1: {
        latest: () => pass,
        priors: () => [],
        asked: () => pass,
        passAgeMs: () => 0,
      },
    },
  });
  const result = await drive(
    mono,
    coldStart(ownListing('poe1'), {
      origin: MARKET_WATCH_ORIGIN_POE1,
      poe1: { market, tierTable: () => null, request },
      ports: marketWatchPorts({
        shopWatch: { account: () => null, listings: () => ({ ok: true, value: [] }) },
        marketWatch: store.marketWatch,
        pricing: store.pricing,
        archive: { read: async () => Promise.resolve({ ok: true, value: line }) },
        buildListingInput: () => ({
          ok: true,
          value: { kind: 'input', input: priced, rung0Hash: 'r0', warnings: [] },
        }),
        salesWatch: () => undefined,
      }),
      trade: {
        ...tradeDeps(clientOf(sent, poe1Page(100, 5)), LEAGUES.poe1, MARKET_WATCH_ORIGIN_POE1),
        delay: async () => Promise.resolve(),
        gateMs: () => 1000,
        signal: new AbortController().signal,
      },
      league: LEAGUES.poe1,
      tradeOptions: { collapse: 'app', currency: null, listed: null },
      tierTable: () => null,
      pseudoTables: () => null,
      ownAccounts: () => [],
      nowMs: () => NOW,
      runId: () => 'c'.repeat(32),
      underLowSinceMs: null,
      storeWritable: () => true,
      logger: { warn: () => undefined },
      runPricing: async (input, ctx, deps) => {
        contexts.push(ctx);
        return runPricing(input, ctx, deps);
      },
    }),
  );
  return { result, asked, contexts, sent };
};

describe('market-watch-poe1', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('a PoE1 own listing with a planted source run on a recorded PoE1 market stores a run of kind reprice, origin market-watch-poe1, in chaos under the PoE1 policy with no liquidity in the run context, in state-poe1.db only, and a newest run younger than 172800000 ms waits', async () => {
    const r = await marketRig(opened, { settings: POE1_ON, page: poe1Page(100, 5) });
    expect(r.specs.map((s) => [s.name, s.game, s.presence, s.enabled()])).toEqual([
      ['market-watch-poe2', 'poe2', { policy: 'ignore', unknown: 'run' }, false],
      [JOB, 'poe1', { policy: 'pause-while-other-game', unknown: 'run' }, true],
    ]);
    await plantSource(r.stores.poe1, { body: BODY, ageMs: REPRICE_WINDOW + 1 });
    expect(await r.tick(JOB)).toBe('changed');
    expect(r.sent).toEqual(
      ['search', 'fetch'].map((kind) => ({
        kind,
        priority: 'background',
        origin: 'market-watch-poe1',
      })),
    );
    const [newest] = rowsOf(r.stores.poe1, 'poe1');
    expect(newest?.run).toMatchObject({ kind: 'replay', status: 'ok', verdict: 'overpriced' });
    expect(newest?.row).toMatchObject({ kind: 'reprice', rulesV: 2 });
    expect(r.written).toEqual([{ game: 'poe1', kind: 'reprice', origin: 'market-watch-poe1' }]);
    // PoE1's policy: the stored pass holds no exalted rate and the run needs none; a replay reads no learned liquidity.
    expect(pricedOf(newest?.row?.answer)).toEqual({
      game: 'poe1',
      league: 'Mercenaries',
      status: 'ok',
      unit: 'chaos',
      rates: ['divine'],
      steps: ['search'],
    });
    expect(rowsOf(r.stores.poe2, 'poe2')).toEqual([]);
    expect(rowsOf(r.stores.poe2, 'poe1')).toEqual([]);

    // The newest run is now this tick's own: the listing waits.
    const before = r.sent.length;
    expect(await r.tick(JOB)).toBe('unchanged');
    expect(r.sent).toHaveLength(before);

    const young = await marketRig(opened, { settings: POE1_ON, page: poe1Page(100, 5) });
    await plantSource(young.stores.poe1, { body: BODY, ageMs: REPRICE_WINDOW - 1 });
    expect(await young.tick(JOB)).toBe('unchanged');
    expect(young.sent).toEqual([]);

    // D-S28P-5: a band whose low is at most 2 chaos is silent.
    const trash = await marketRig(opened, { settings: POE1_ON, page: poe1Page(2, 0), ask: 50 });
    await plantSource(trash.stores.poe1, { body: BODY, ageMs: REPRICE_WINDOW + 1 });
    await trash.tick(JOB);
    expect(rowsOf(trash.stores.poe1, 'poe1')[0]?.run).toMatchObject({
      status: 'ok',
      verdict: 'silent',
    });
  });

  describe("over PoE1 game data's listing input (R4a)", () => {
    let poe1: Result<GameData, string> = { ok: false, error: 'not loaded' };
    beforeAll(async () => {
      const aptBundleUrl = await ensureAptCoreBundle();
      poe1 = await loadPoe1GameData(
        { dir: GAME_DATA_DIR, bundleUrl: aptBundleUrl, aptBundleUrl },
        { debug: () => undefined, info: () => undefined, error: () => undefined },
      );
    }, 120_000);

    const row = (name: string) => readFixture(`${LISTINGS}/${name}.fetch.json`);
    const tickOver = async (listed: string) => {
      const line = JSON.stringify({ v: 1, kind: 'fetch', body: `{"result":[${listed}]}` });
      const r = await marketRig(opened, {
        settings: POE1_ON,
        page: poe1Page(100, 5),
        lines: { poe1: line, poe2: line },
        parts: { gameDataOf: () => poe1 },
      });
      const outcome = await r.tick(JOB);
      const view = r.stores.poe1.store.marketWatch.queueView(LEAGUES.poe1);
      return { r, outcome, deferral: view.ok ? view.value.deferral(mine()) : 'unread' };
    };

    it('the registered job prices a captured row once, in chaos under the PoE1 policy, origin market-watch-poe1, at background', async () => {
      const { r, outcome } = await tickOver(row('rare-boots'));
      expect(outcome).toBe('changed');
      expect(r.written).toEqual([{ game: 'poe1', kind: 'run', origin: 'market-watch-poe1' }]);
      const rows = rowsOf(r.stores.poe1, 'poe1');
      expect(rows).toHaveLength(1);
      expect(rows[0]?.row).toMatchObject({ kind: 'run', rulesV: 2, category: 'Boots' });
      expect(pricedOf(rows[0]?.row?.answer)).toMatchObject({
        game: 'poe1',
        status: 'ok',
        unit: 'chaos',
        rates: ['divine'],
      });
      expect(new Set(r.sent.map((s) => `${s.priority} ${s.origin}`))).toEqual(
        new Set(['background market-watch-poe1']),
      );
      expect(rowsOf(r.stores.poe2, 'poe2')).toEqual([]);
    });

    it('a row with no item text sends nothing, writes no row and is deferred as archive', async () => {
      const bare = row('rare-boots').replace(/"text":"[^"]+"/, '"text":""');
      const { r, outcome, deferral } = await tickOver(bare);
      expect(outcome).toBe('unchanged');
      expect([r.written, r.sent, rowsOf(r.stores.poe1, 'poe1')]).toEqual([[], [], []]);
      expect(deferral).toMatchObject({ misses: 1, reason: 'archive' });
    });

    it('a row whose text cannot be rebuilt sends nothing and writes one refused not-ported row, as S12b R5', async () => {
      const { r } = await tickOver(row('refused-summed'));
      expect(r.sent).toEqual([]);
      expect(r.written).toEqual([{ game: 'poe1', kind: 'refused', origin: 'market-watch-poe1' }]);
      expect(rowsOf(r.stores.poe1, 'poe1')[0]?.row).toMatchObject({
        kind: 'refused',
        status: null,
      });
    });
  });

  it('a replay whose pass is older than 24 h sends nothing, writes nothing and defers nothing, the pass wanted', async () => {
    const wanted: string[] = [];
    const pass = poe1PassOf(LEAGUES.poe1, NOW - DAY_MS - 1);
    const r = await marketRig(opened, {
      settings: POE1_ON,
      page: poe1Page(100, 5),
      peers: {
        ninjaPoe1: {
          latest: () => pass,
          priors: () => [],
          asked: () => {
            wanted.push('poe1');
            return pass;
          },
          passAgeMs: () => DAY_MS + 1,
        },
      },
    });
    await plantSource(r.stores.poe1, { body: BODY, ageMs: REPRICE_WINDOW + 1 });
    expect(await r.tick(JOB)).toBe('yielded');
    expect([r.sent, r.written, wanted]).toEqual([[], [], ['poe1']]);
    const view = r.stores.poe1.store.marketWatch.queueView(LEAGUES.poe1);
    expect(view.ok ? view.value.deferral(mine()) : null).toMatchObject({ misses: 0 });

    // At 24 h exactly the replay prices.
    const fresh = await marketRig(opened, {
      settings: POE1_ON,
      page: poe1Page(100, 5),
      passAgeMs: DAY_MS,
    });
    await plantSource(fresh.stores.poe1, { body: BODY, ageMs: REPRICE_WINDOW + 1 });
    expect(await fresh.tick(JOB)).toBe('changed');
  });

  it('a cold start on a pass older than 24 h carries the old-market warning after its own, a fresh one none, and an exchange kind runs too, never refused as a PoE2 one is', async () => {
    const warningsAt = async (ageMs: number, priced = poe1Input()): Promise<readonly string[]> => {
      const r = await marketRig(opened, { settings: POE1_ON });
      await coldRun(r, poe1PassOf(LEAGUES.poe1, NOW - ageMs), priced);
      const [newest] = rowsOf(r.stores.poe1, 'poe1');
      const run = parseJson(newest?.row?.answer ?? '', PriceRunSchema, 'PriceRun');
      return run.ok ? run.value.warnings.filter((w) => w.startsWith('Old prices:')) : ['no run'];
    };
    expect(await warningsAt(DAY_MS + 1)).toHaveLength(1);
    expect(await warningsAt(0)).toEqual([]);
    const exchange = { refName: 'Divine Orb', tradeTag: null, stackSize: 5 };
    expect(await warningsAt(0, { ...poe1Input(), mode: 'exchange', exchange })).toEqual([]);
  });

  it('a cold start over an injected PoE1 listing input runs the walk under the PoE1 policy in chaos, and the registered job with no PoE1 game data answers no-input, writes no row and sends nothing', async () => {
    const r = await marketRig(opened, { settings: POE1_ON, page: poe1Page(100, 5) });
    expect(await r.tick(JOB)).toBe('yielded');
    expect(r.sent).toEqual([]);
    expect(rowsOf(r.stores.poe1, 'poe1')).toEqual([]);
    const held = r.stores.poe1.store.marketWatch.queueView(LEAGUES.poe1);
    expect(held.ok ? held.value.deferral(mine()) : 'unread').toBeNull();

    const pass = poe1PassOf(LEAGUES.poe1, NOW);
    const { result, asked, contexts, sent } = await coldRun(r, pass);
    expect(result).toMatchObject({ kind: 'wrote', pass: 'cold-start' });
    // The PoE1 policy builds its bodies through APT's builder, PoE2's never calls it.
    expect(new Set(asked)).toEqual(new Set(['poe1']));
    expect(
      contexts.map((c) => [c.rates === pass.pass.rates, 'liquidity' in c, c.priority]),
    ).toEqual([[true, false, 'background']]);
    const [newest] = rowsOf(r.stores.poe1, 'poe1');
    expect(newest?.row).toMatchObject({ rulesV: 2 });
    expect(r.written).toEqual([{ game: 'poe1', kind: 'run', origin: 'market-watch-poe1' }]);
    expect(pricedOf(newest?.row?.answer)).toMatchObject({
      game: 'poe1',
      status: 'ok',
      unit: 'chaos',
      rates: ['divine'],
    });
    expect(new Set(sent.map((s) => `${s.priority} ${s.origin}`))).toEqual(
      new Set(['background market-watch-poe1']),
    );
  });

  it('its shop is read through shopWatchFor poe1 and shopWatch is never called, and a salesWatchFor provided after market-watch registered is read at the next tick', async () => {
    const poe2Read = (): never => {
      throw new Error('PoE2 shop read');
    };
    const asked: string[] = [];
    const sold = { on: false };
    const r = await marketRig(opened, {
      settings: POE1_ON,
      page: poe1Page(100, 5),
      peers: {
        shopWatch: { account: () => 'x', listings: poe2Read, lastBaseline: poe2Read },
        shopWatchFor: (game) => {
          asked.push(game);
          return {
            account: () => 'Seller1#0001',
            listings: () => ({ ok: true, value: [ownListing('poe1')] }),
            lastBaseline: poe2Read,
          };
        },
        salesWatchFor: (game) =>
          sold.on && game === 'poe1'
            ? {
                soldOf: () => ({ ok: true, value: null }),
                soldMap: () => ({
                  ok: true,
                  value: new Map([
                    [
                      mine(),
                      {
                        listingId: mine(),
                        soldAt: 1,
                        amount: 1,
                        currency: 'chaos',
                        chaosValue: 1,
                      },
                    ],
                  ]),
                }),
              }
            : undefined,
      },
    });
    await plantSource(r.stores.poe1, { body: BODY, ageMs: REPRICE_WINDOW + 1 });
    expect(r.specs.find((s) => s.name === JOB)?.enabled()).toBe(true);
    sold.on = true;
    expect(await r.tick(JOB)).toBe('unchanged');
    expect(r.sent).toEqual([]);
    sold.on = false;
    expect(await r.tick(JOB)).toBe('changed');
    expect(r.sent.length).toBeGreaterThan(0);
    expect(new Set(asked)).toEqual(new Set(['poe1']));
  });

  it('no PoE1 league, no watched account and no PoE1 client answer missed and send nothing', async () => {
    const leagueless = await marketRig(opened, {
      settings: POE1_ON,
      parts: { leagueOf: () => null },
    });
    expect(leagueless.specs.find((s) => s.name === JOB)?.enabled()).toBe(false);
    await leagueless.tick(JOB);
    expect(leagueless.sent).toEqual([]);

    const unwatched = await marketRig(opened, {
      settings: POE1_ON,
      peers: {
        shopWatchFor: () => ({
          account: () => null,
          listings: () => ({ ok: true, value: [] }),
          lastBaseline: () => null,
        }),
      },
    });
    expect(unwatched.specs.find((s) => s.name === JOB)?.enabled()).toBe(false);
    await unwatched.tick(JOB);
    expect(unwatched.sent).toEqual([]);

    const clientless = await marketRig(opened, {
      settings: POE1_ON,
      page: poe1Page(100, 5),
      peers: { tradeFor: () => undefined },
    });
    await plantSource(clientless.stores.poe1, { body: BODY, ageMs: REPRICE_WINDOW + 1 });
    expect(await clientless.tick(JOB)).toBe('yielded');
    expect(clientless.sent).toEqual([]);
    expect(rowsOf(clientless.stores.poe1, 'poe1')).toHaveLength(1);

    const storeless = await marketRig(opened, {
      settings: POE1_ON,
      parts: {
        storeFor: (game) => ({ ok: false, error: { code: 'store.unavailable', game } }),
      },
    });
    expect(storeless.specs.map((s) => s.name)).toEqual(['market-watch-poe2']);
  });
});
