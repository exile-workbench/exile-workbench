// @layer unit. S8 Task 16 (R8, R10, R14, R31, AC8, AC10, AC15, AC36): a complete pass stored as one row through one insertPass in flight, on a fake clock and a fake store.
// S17 R4, R5, R13 (AC4): the v2 row over NinjaType, a given-up unique type never refuses an exchange price, the core-guard log.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NinjaExchangeOverviewSchema,
  NinjaPassSchema,
  NinjaPriceTableSchema,
  parseJson,
} from '@exile-workbench/contracts';
import { derivePriceTable, priceExchange } from '@exile-workbench/pricing';
import type { NinjaPassRow } from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  durableArchive,
  earlierRow,
  exaltedCurrencyAnswer,
  fakeStore,
  fullPass,
  type InsertAnswer,
  type ScriptStep,
} from './full-pass.testkit.ts';
import { createNinjaRuntime } from './runtime.ts';
import { createPassStore } from './store-pass.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const OTHER_LEAGUE = LeagueIdSchema.parse('Standard');
const THIRD_LEAGUE = LeagueIdSchema.parse('Hardcore Rise of the Abyssal');
const WALL_MS = 1_800_000_000_000;
const MONO_MS = 50_000_000;
const TICK_MS = 30_000;
const HOLD_MS = 300_000;
const FIXTURES = 'packages/pricing/src/ninja/fixtures/';
// AC15: the sha256 of the recorded Currency fixture's bytes (PROVENANCE.md).
const CURRENCY_SHA256 = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
const FILES = {
  Currency: 'poe2-exchange-currency.json',
  UncutGems: 'poe2-exchange-uncut-gems.json',
  LineageSupportGems: 'poe2-exchange-lineage-support-gems.json',
} as const;

type FixtureType = keyof typeof FILES;

const PartsSchema = z.record(
  z.string(),
  z.strictObject({ file: z.string(), offset: z.number(), length: z.number() }),
);

const answerOf = (
  archive: ReturnType<typeof durableArchive>,
  o: { readonly type: FixtureType; readonly wallMs: number },
) => {
  const body = readFixture(`${FIXTURES}${FILES[o.type]}`);
  const overview = parseJson(body, NinjaExchangeOverviewSchema, 'NinjaExchangeOverview');
  if (!overview.ok) {
    throw new Error(`${o.type} fixture does not parse`);
  }
  return {
    type: o.type,
    body,
    overview: overview.value,
    ref: archive.append(body),
    wallMs: o.wallMs,
  };
};

/** A pass of the given types, every other type given up; the first answer stamped at `firstMs`. */
const passOf = (types: readonly FixtureType[], firstMs = WALL_MS, league = LEAGUE) => {
  const archive = durableArchive();
  const answers = types.map((type, i) => answerOf(archive, { type, wallMs: firstMs + i * 61_000 }));
  const missing = NINJA_EXCHANGE_TYPES.filter((t) => !types.some((type) => type === t));
  return { archive, pass: { league, answers, missing } };
};

const harness = (script: readonly ScriptStep[]) => {
  const clock = { now: MONO_MS };
  const logs: Readonly<Record<string, unknown>>[] = [];
  const fake = fakeStore(script);
  const runtime = createNinjaRuntime({
    notBeforeMs: () => null,
    store: fake.store,
    leagues: [LEAGUE, OTHER_LEAGUE, THIRD_LEAGUE],
    clock: { now: () => clock.now, setTimer: () => () => undefined },
    wallMs: () => WALL_MS + (clock.now - MONO_MS),
    enabled: () => true,
    gameRunning: () => null,
    fillOf: () => ({ state: 'idle', waitMs: null }),
    runNow: async () => Promise.resolve(undefined),
  });
  const stored: NinjaPassRow[] = [];
  const passStore = createPassStore({
    notBeforeMs: () => null,
    independentRate: null,
    store: fake.store,
    clock: { now: () => clock.now },
    wallMs: () => WALL_MS + 2_000_000 + (clock.now - MONO_MS),
    onStored: (row) => {
      stored.push(row);
      runtime.onStored(row);
    },
    onHeld: runtime.onHeld,
    logger: { info: (f) => logs.push(f), warn: (f) => logs.push(f) },
  });
  return { clock, logs, fake, runtime, stored, passStore };
};

/** Lets a settled fake `insertPass` deliver its answer: no real timer. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
};

const queueFull = (): InsertAnswer => ({
  ok: false,
  error: { code: 'store.queue_full', detail: 'writer queue over its bound' },
});

/** The view's `from` and read types when it is ready: a missing view fails the test here. */
const readyFrom = (view: ReturnType<ReturnType<typeof createNinjaRuntime>['view']>) => {
  if (view.kind !== 'ready') {
    throw new Error(`the view is missing: ${view.reason}`);
  }
  return { ...view.from, readTypes: view.table.readTypes };
};

describe('store pass', () => {
  it('one insertPass whose parts resolve to durable ninja lines, a never-returning fsync shows no row, 5 ticks while pending start no second insertPass', async () => {
    const h = harness(['never']);
    const { archive, pass } = passOf(['Currency', 'UncutGems', 'LineageSupportGems']);

    expect(h.passStore.submit(pass, h.clock.now)).toBe('pending');
    await flush();

    expect(h.fake.inserts).toHaveLength(1);
    const [row] = h.fake.inserts;
    const parts = parseJson(row?.parts ?? '', PartsSchema, 'parts');
    expect(parts.ok && Object.keys(parts.value)).toEqual([
      'Currency',
      'UncutGems',
      'LineageSupportGems',
    ]);
    expect(parts.ok && Object.values(parts.value)).toEqual(archive.durable);
    expect(row?.missing).toBe(
      '["Fragments","Abyss","Essences","SoulCores","Idols","Runes","Ritual","Expedition","Delirium","Breach","Verisium","Forgemarks"]',
    );
    expect(row?.first_download_ms).toBe(WALL_MS);

    const answers: string[] = [];
    for (let tick = 0; tick < 5; tick += 1) {
      h.clock.now += TICK_MS;
      answers.push(h.passStore.submit(pass, h.clock.now));
      await flush();
    }
    expect(answers).toEqual(['pending', 'pending', 'pending', 'pending', 'pending']);
    expect(h.fake.inserts).toHaveLength(1);
    const visible = h.fake.store.newest(LEAGUE, 1);
    expect(visible.ok && visible.value.length).toBe(0);
    expect(h.stored).toHaveLength(0);
  });

  it("a pass whose first answer is stamped after the row's ts stores first_download_ms = ts (AC8)", async () => {
    const h = harness([{ ok: true, value: { id: 1 } }]);
    // The pass store's wall clock reads WALL_MS + 2000000: the answers carry later stamps.
    const { pass } = passOf(['Currency', 'UncutGems'], WALL_MS + 3_000_000);

    expect(h.passStore.submit(pass, h.clock.now)).toBe('pending');
    await flush();

    expect(h.fake.inserts[0]?.ts).toBe(WALL_MS + 2_000_000);
    expect(h.fake.inserts[0]?.first_download_ms).toBe(WALL_MS + 2_000_000);
  });

  it("the Currency fixture's bytes store currency_sha256 e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1", async () => {
    const h = harness([{ ok: true, value: { id: 1 } }]);
    const { pass } = passOf(['Currency']);

    expect(h.passStore.submit(pass, h.clock.now)).toBe('pending');
    await flush();

    expect(h.fake.inserts[0]?.currency_sha256).toBe(CURRENCY_SHA256);
    expect(h.stored[0]?.currency_sha256).toBe(CURRENCY_SHA256);
    expect(h.passStore.submit(pass, h.clock.now)).toBe('stored');
  });

  it('store.queue_full serves the pass held off Currency, the tick fails, no insertPass for 300000 ms, then the same row once', async () => {
    const h = harness([queueFull(), { ok: true, value: { id: 7 } }]);
    const { pass } = passOf(['Currency', 'UncutGems']);
    const refusedAt = h.clock.now;

    expect(h.passStore.submit(pass, h.clock.now)).toBe('pending');
    await flush();

    const held = readyFrom(h.runtime.view(LEAGUE));
    expect(held.source).toBe('held');
    expect(held.bodySha256).toBe(CURRENCY_SHA256);
    expect(held.downloadedMs).toBe(WALL_MS);
    expect(held.readTypes).toEqual(['Currency']);
    expect(h.passStore.submit(pass, h.clock.now)).toBe('refused');

    const waiting: string[] = [];
    for (const at of [TICK_MS, 150_000, HOLD_MS - 1]) {
      h.clock.now = refusedAt + at;
      waiting.push(h.passStore.submit(pass, h.clock.now));
      await flush();
    }
    expect(waiting).toEqual(['pending', 'pending', 'pending']);
    expect(h.fake.inserts).toHaveLength(1);

    h.clock.now = refusedAt + HOLD_MS;
    expect(h.passStore.submit(pass, h.clock.now)).toBe('pending');
    await flush();
    expect(h.fake.inserts).toHaveLength(2);
    expect(h.fake.inserts[1]).toBe(h.fake.inserts[0]);

    h.clock.now += TICK_MS;
    expect(h.passStore.submit(pass, h.clock.now)).toBe('stored');
    expect(h.passStore.submit(pass, h.clock.now)).toBe('stored');
    expect(h.fake.inserts).toHaveLength(2);
    const stored = readyFrom(h.runtime.view(LEAGUE));
    expect(stored.source).toBe('archived');
    expect(stored.overviewId).toBe(7);
  });

  it("a league change during an insertPass: the old league's late row moves that league's memo, no held-dropped line, the next league's pass stores", async () => {
    const h = harness(['manual', { ok: true, value: { id: 2 } }]);
    const old = passOf(['Currency'], WALL_MS, OTHER_LEAGUE).pass;
    const next = passOf(['Currency', 'UncutGems'], WALL_MS, LEAGUE).pass;

    expect(h.passStore.submit(old, h.clock.now)).toBe('pending');
    h.passStore.drop();
    h.fake.settleManual({ ok: true, value: { id: 1 } });
    await flush();

    expect(h.stored.map((r) => [r.league, r.id])).toEqual([[OTHER_LEAGUE, 1]]);
    expect(readyFrom(h.runtime.view(OTHER_LEAGUE)).overviewId).toBe(1);
    expect(h.runtime.view(LEAGUE).kind).toBe('missing');
    expect(h.logs.filter((l) => l['event'] === 'ninja.held-dropped')).toEqual([]);

    h.clock.now += TICK_MS;
    expect(h.passStore.submit(next, h.clock.now)).toBe('pending');
    await flush();
    expect(h.fake.inserts.map((r) => r.league)).toEqual([OTHER_LEAGUE, LEAGUE]);
    expect(h.passStore.submit(next, h.clock.now)).toBe('stored');
    expect(h.stored.map((r) => r.id)).toEqual([1, 2]);
    expect(readyFrom(h.runtime.view(LEAGUE)).overviewId).toBe(2);
    expect(readyFrom(h.runtime.view(OTHER_LEAGUE)).overviewId).toBe(1);
  });

  it("a same-league drop during an insertPass: the late row moves the memo and leaves the next pass's held body to be logged when dropped", async () => {
    const h = harness(['manual']);
    const old = passOf(['Currency']).pass;
    const [currency] = old.answers;
    if (currency === undefined) {
      throw new Error('the pass holds a Currency answer');
    }
    const nextHeld = {
      league: LEAGUE,
      downloadedMs: WALL_MS + 600_000,
      table: derivePriceTable({
        bodies: [currency],
        currencySha256: 'f'.repeat(64),
        tradeTagToRefName: new Map(),
        history: [],
      }),
    };

    h.passStore.submit(old, h.clock.now);
    h.passStore.drop();
    h.runtime.onHeld(nextHeld);
    h.fake.settleManual({ ok: true, value: { id: 5 } });
    await flush();

    expect(readyFrom(h.runtime.view(LEAGUE)).overviewId).toBe(5);
    expect(h.runtime.dropHeld(LEAGUE)).toBe(nextHeld);
  });

  it("a refusal settled before a drop sets no hold on the next pass's first insertPass", async () => {
    const h = harness([queueFull(), { ok: true, value: { id: 6 } }]);

    h.passStore.submit(passOf(['Currency'], WALL_MS, OTHER_LEAGUE).pass, h.clock.now);
    await flush();
    h.passStore.drop();
    const next = passOf(['Currency']).pass;
    expect(h.passStore.submit(next, h.clock.now)).toBe('pending');
    await flush();

    expect(h.fake.inserts.map((r) => r.league)).toEqual([OTHER_LEAGUE, LEAGUE]);
    expect(h.passStore.submit(next, h.clock.now)).toBe('stored');
  });

  it("a late refusal after a league change serves no held rates, logs it ignored and sets no hold on the next league's insert", async () => {
    const h = harness(['manual', { ok: true, value: { id: 3 } }]);
    const old = passOf(['Currency'], WALL_MS, OTHER_LEAGUE).pass;
    const next = passOf(['Currency'], WALL_MS, LEAGUE).pass;

    h.passStore.submit(old, h.clock.now);
    h.passStore.drop();
    h.fake.settleManual(queueFull());
    await flush();

    expect(h.runtime.view(OTHER_LEAGUE).kind).toBe('missing');
    expect(h.logs.filter((l) => l['event'] === 'ninja.store-refused')).toEqual([]);
    expect(h.logs.filter((l) => l['event'] === 'ninja.store-ignored')).toEqual([
      { event: 'ninja.store-ignored', league: OTHER_LEAGUE, code: 'store.queue_full' },
    ]);
    expect(h.passStore.submit(next, h.clock.now)).toBe('pending');
    await flush();
    expect(h.fake.inserts).toHaveLength(2);
    expect(h.passStore.submit(next, h.clock.now)).toBe('stored');
  });

  it("two league changes during one insertPass: the late row moves only its own league's memo and the last league stores", async () => {
    const h = harness(['manual', { ok: true, value: { id: 4 } }]);
    const first = passOf(['Currency'], WALL_MS, OTHER_LEAGUE).pass;
    const second = passOf(['Currency'], WALL_MS, THIRD_LEAGUE).pass;
    const last = passOf(['Currency'], WALL_MS, LEAGUE).pass;

    h.passStore.submit(first, h.clock.now);
    h.passStore.drop();
    expect(h.passStore.submit(second, h.clock.now)).toBe('pending');
    h.passStore.drop();
    h.fake.settleManual({ ok: true, value: { id: 1 } });
    await flush();

    expect(h.stored.map((r) => [r.league, r.id])).toEqual([[OTHER_LEAGUE, 1]]);
    expect(readyFrom(h.runtime.view(OTHER_LEAGUE)).overviewId).toBe(1);
    expect(h.runtime.view(THIRD_LEAGUE).kind).toBe('missing');
    expect(h.logs.filter((l) => l['event'] === 'ninja.held-dropped')).toEqual([]);
    expect(h.passStore.submit(last, h.clock.now)).toBe('pending');
    await flush();
    expect(h.fake.inserts.map((r) => r.league)).toEqual([OTHER_LEAGUE, LEAGUE]);
    expect(h.passStore.submit(last, h.clock.now)).toBe('stored');
    expect(readyFrom(h.runtime.view(LEAGUE)).overviewId).toBe(4);
  });

  it('a manually settled insertPass with no league change commits and moves the memo as before', async () => {
    const h = harness(['manual']);
    const { pass } = passOf(['Currency', 'UncutGems']);

    expect(h.passStore.submit(pass, h.clock.now)).toBe('pending');
    expect(h.passStore.submit(pass, h.clock.now)).toBe('pending');
    h.fake.settleManual({ ok: true, value: { id: 9 } });
    await flush();

    expect(h.stored.map((r) => r.id)).toEqual([9]);
    expect(h.passStore.submit(pass, h.clock.now)).toBe('stored');
    expect(readyFrom(h.runtime.view(LEAGUE)).overviewId).toBe(9);
    expect(h.logs.filter((l) => l['event'] === 'ninja.stored')).toHaveLength(1);
  });

  it('a new pass over a refused one no row holds logs the dropped held rates with downloadedMs and bodySha256', async () => {
    const h = harness([queueFull(), 'never']);
    const first = passOf(['Currency']).pass;

    h.passStore.submit(first, h.clock.now);
    await flush();
    h.clock.now += HOLD_MS;
    h.passStore.submit(passOf(['Currency', 'UncutGems']).pass, h.clock.now);

    const dropped = h.logs.filter((l) => l['event'] === 'ninja.held-dropped');
    expect(dropped).toEqual([
      {
        event: 'ninja.held-dropped',
        league: LEAGUE,
        downloadedMs: WALL_MS,
        bodySha256: CURRENCY_SHA256,
      },
    ]);
  });
});

describe('store pass', () => {
  it('a pass that gave up UniqueJewels is stored with missing UniqueJewels, the view is ready with missingTypes [] and priceExchange prices an essence', async () => {
    const h = harness([{ ok: true, value: { id: 1 } }]);
    const pass = fullPass({ league: LEAGUE, wallMs: WALL_MS, append: durableArchive().append });

    expect(h.passStore.submit(pass, h.clock.now)).toBe('pending');
    await flush();

    expect(h.fake.inserts[0]?.missing).toBe('["UniqueJewels"]');
    const view = h.runtime.view(LEAGUE);
    expect(view.kind === 'ready' ? view.missingTypes : view.reason).toEqual([]);
    const essence = priceExchange(
      { refName: 'Essence of Command', tradeTag: null, stackSize: null },
      view,
    );
    expect(essence.ok && essence.value.status).toBe('ok');
  });

  it('the row carries prices_v 2 and types and missing over NinjaType', async () => {
    const h = harness([{ ok: true, value: { id: 1 } }]);
    const pass = fullPass({ league: LEAGUE, wallMs: WALL_MS, append: durableArchive().append });

    h.passStore.submit(pass, h.clock.now);
    await flush();

    const row = h.fake.inserts[0];
    expect(row?.prices_v).toBe(2);
    expect(row?.types).toBe(JSON.stringify([...NINJA_EXCHANGE_TYPES, 'UniqueFlasks']));
    const prices = parseJson(row?.prices ?? '', NinjaPriceTableSchema, 'prices');
    expect(prices.ok && prices.value.v).toBe(2);
    expect(prices.ok && Object.keys(prices.value.uniques)).toEqual([
      "Olroth's Resolve",
      'Opportunity',
    ]);
    const payload = parseJson(row?.payload ?? '', NinjaPassSchema, 'payload');
    expect(payload.ok && payload.value.v).toBe(2);
    expect(payload.ok && payload.value.missing).toEqual(['UniqueJewels']);
  });

  it('S37 R11 (review C1): a Currency quoted in exalted at a rate the core guard clamps is refused closed, never inserted', () => {
    const h = harness([{ ok: true, value: { id: 4 } }]);
    const earlier = (id: number) =>
      earlierRow({
        league: LEAGUE,
        id,
        divineChaos: 10.67,
        wallMs: WALL_MS,
        currencySha256: CURRENCY_SHA256,
      });
    // Three rows at 761.1 exalted per divine, then a divine row of 8000: over 10x.
    h.fake.committed.push(earlier(3), earlier(2), earlier(1));
    const answer = exaltedCurrencyAnswer({ divineRow: 8000, wallMs: WALL_MS });
    const pass = { league: LEAGUE, answers: [answer], missing: [] };

    expect(h.passStore.submit(pass, h.clock.now)).toBe('not-rebased');
    expect(h.fake.inserts).toEqual([]);
    expect(h.logs).toContainEqual({
      event: 'ninja.rebase-refused',
      league: LEAGUE,
      scope: 'pass',
      types: ['Currency'],
      why: 'poe.ninja quoted Currency in exalted at 8000 exalted per divine, outside 10x of its last 6 passes (bound 761.1): the pass is not re-based and not stored',
    });
    expect(h.stored).toEqual([]);
  });

  it('a core-guarded row logs one ninja.core-guard line with league, rate, raw and bound', async () => {
    const h = harness([{ ok: true, value: { id: 4 } }]);
    const earlier = (id: number) =>
      earlierRow({
        league: LEAGUE,
        id,
        divineChaos: 1,
        wallMs: WALL_MS,
        currencySha256: CURRENCY_SHA256,
      });
    h.fake.committed.push(earlier(3), earlier(2), earlier(1));
    const { pass } = passOf(['Currency']);

    h.passStore.submit(pass, h.clock.now);
    await flush();

    expect(h.logs.filter((l) => l['event'] === 'ninja.core-guard')).toEqual([
      { event: 'ninja.core-guard', league: LEAGUE, rate: 'chaos', raw: 10.67, bound: 1 },
    ]);
    expect(h.fake.inserts[0]?.divine_chaos).toBe(1);
  });
});
