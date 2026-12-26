// @layer unit. S8 Task 17 (R16, R15, R29, R30, AC18, AC39): the view answers from memory, a read with no servable pass asks the job.
// S17 R25, R28 (AC26): v1 rows still serve and guard, the unique types' age from memory.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NinjaExchangeOverviewSchema,
  NinjaPriceTableSchema,
  parseJson,
} from '@exile-workbench/contracts';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNinjaRuntime } from './runtime.ts';
import { createPassStore } from './store-pass.ts';

type NinjaPassInsert = Parameters<NinjaStore['insertPass']>[0];

const CURRENCY = 'packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const WALL_MS = 1_800_000_000_000;
const MONO_MS = 50_000_000;
const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
const OLD_MS = 10_800_000;

const tableOf = (readTypes: readonly string[]) =>
  NinjaPriceTableSchema.parse({
    v: 1,
    divineChaos: 10,
    exaltedPerDivine: 500,
    exaltedChaos: 0.02,
    byTradeId: { chaos: 1, divine: 10, exalted: 0.02 },
    lines: {},
    readTypes,
    currencySha256: SHA,
  });

const PRICES = JSON.stringify(tableOf([...NINJA_EXCHANGE_TYPES]));

const row = (id: number, firstDownloadMs: number): NinjaPassRow => ({
  id,
  league: LEAGUE,
  ts: firstDownloadMs,
  first_download_ms: firstDownloadMs,
  currency_sha256: SHA,
  divine_chaos: 10,
  exalted_per_divine: 500,
  types: '[]',
  missing: '[]',
  parts: '{}',
  prices_v: 1,
  prices: PRICES,
  payload: '{}',
});

type Harness = {
  readonly runtime: ReturnType<typeof createNinjaRuntime>;
  readonly runNows: boolean[];
  readonly storeReads: () => number;
  readonly advance: (ms: number) => void;
};

const harness = (stored: NinjaPassRow | null): Harness => {
  const now = { mono: MONO_MS };
  let reads = 0;
  const store: Pick<NinjaStore, 'newest'> = {
    newest: () => {
      reads += 1;
      return { ok: true, value: stored === null ? [] : [stored] };
    },
  };
  const runNows: boolean[] = [];
  const runtime = createNinjaRuntime({
    notBeforeMs: () => null,
    store,
    leagues: [LEAGUE],
    clock: { now: () => now.mono, setTimer: () => () => undefined },
    wallMs: () => WALL_MS,
    enabled: () => true,
    gameRunning: () => null,
    fillOf: () => ({ state: 'idle', waitMs: null }),
    runNow: async (o) => {
      runNows.push(o.force);
      return Promise.resolve('yielded');
    },
  });
  return {
    runtime,
    runNows,
    storeReads: () => reads,
    advance: (ms) => {
      now.mono += ms;
    },
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('read path', () => {
  it('1000 view reads reach a throwing network 0 times and a read with no servable pass marks interest and calls runNow once per read', () => {
    // The runtime's deps hold no network: a read reaches neither the store after the start read nor JSON.parse.
    const fresh = harness(row(3, WALL_MS - 60_000));
    const parses = vi.spyOn(JSON, 'parse');
    for (let i = 0; i < 1000; i += 1) {
      expect(fresh.runtime.view(LEAGUE).kind).toBe('ready');
    }
    expect(fresh.storeReads()).toBe(1);
    expect(parses).not.toHaveBeenCalled();
    expect(fresh.runNows).toHaveLength(0);
    expect(fresh.runtime.state.lastReadMonoMs(LEAGUE)).toBe(MONO_MS);

    const old = harness(row(4, WALL_MS - OLD_MS));
    expect(old.runtime.state.lastReadMonoMs(LEAGUE)).toBeNull();
    for (let i = 1; i <= 5; i += 1) {
      old.advance(1000);
      expect(old.runtime.view(LEAGUE)).toMatchObject({ kind: 'missing', reason: 'too-old' });
      expect(old.runNows).toStrictEqual(Array.from({ length: i }, () => false));
      expect(old.runtime.state.lastReadMonoMs(LEAGUE)).toBe(MONO_MS + i * 1000);
    }
    expect(old.storeReads()).toBe(1);

    const none = harness(null);
    expect(none.runtime.view(LEAGUE)).toMatchObject({ kind: 'missing', reason: 'no-pass' });
    expect(none.runNows).toStrictEqual([false]);
    expect(none.runtime.view(null)).toMatchObject({ kind: 'missing', reason: 'no-league' });
    expect(none.runNows).toStrictEqual([false]);
  });

  it('disabled, a failed start read: the next view read retries the store and serves the 1 h row', () => {
    const script = [false, true];
    const reads: boolean[] = [];
    const store: Pick<NinjaStore, 'newest'> = {
      newest: () => {
        const ok = script[reads.length] ?? true;
        reads.push(ok);
        return ok
          ? { ok: true, value: [row(8, WALL_MS - 3_600_000)] }
          : { ok: false, error: { code: 'store.read', detail: 'database is locked' } };
      },
    };
    const runtime = createNinjaRuntime({
      notBeforeMs: () => null,
      store,
      leagues: [LEAGUE],
      clock: { now: () => MONO_MS, setTimer: () => () => undefined },
      wallMs: () => WALL_MS,
      enabled: () => false,
      gameRunning: () => null,
      fillOf: () => ({ state: 'idle', waitMs: null }),
      runNow: async () => Promise.resolve('yielded'),
    });
    expect(reads).toStrictEqual([false]);

    expect(runtime.view(LEAGUE)).toMatchObject({
      kind: 'ready',
      from: { source: 'archived', overviewId: 8 },
    });
    expect(runtime.view(LEAGUE)).toMatchObject({ kind: 'ready' });
    expect(reads).toStrictEqual([false, true]);
  });

  it('a read after a new stored pass answers the new row id and the first memo is gone', () => {
    const h = harness(row(5, WALL_MS - 60_000));
    expect(h.runtime.view(LEAGUE)).toMatchObject({ kind: 'ready', from: { overviewId: 5 } });
    expect(h.runtime.state.memoRowIds()).toStrictEqual([5]);

    h.runtime.onStored(row(6, WALL_MS - 1_000));
    expect(h.runtime.view(LEAGUE)).toMatchObject({
      kind: 'ready',
      from: { source: 'archived', overviewId: 6, downloadedMs: WALL_MS - 1_000 },
    });
    expect(h.runtime.state.memoRowIds()).toStrictEqual([6]);
    expect(h.storeReads()).toBe(1);
  });
});

/** An M1 row's prices, written as S8 wrote them: v 1, no uniques. */
const v1Prices = (divineChaos: number): string =>
  JSON.stringify({
    v: 1,
    divineChaos,
    exaltedPerDivine: 500,
    exaltedChaos: divineChaos / 500,
    byTradeId: { chaos: 1, divine: divineChaos, exalted: divineChaos / 500 },
    lines: {},
    readTypes: [...NINJA_EXCHANGE_TYPES],
    currencySha256: SHA,
  });

const v1Row = (id: number, divineChaos: number): NinjaPassRow => ({
  ...row(id, WALL_MS - 60_000 * id),
  prices: v1Prices(divineChaos),
});

describe('read path', () => {
  it('a v1 newest row serves ready, the next v2 pass reads it as a guard point, and prices {} stays unreadable', async () => {
    const h = harness(v1Row(1, 1));
    expect(h.runtime.view(LEAGUE)).toMatchObject({
      kind: 'ready',
      from: { source: 'archived', overviewId: 1 },
      table: { v: 2, divineChaos: 1, uniques: {} },
    });

    const history = [v1Row(3, 1), v1Row(2, 1), v1Row(1, 1)];
    const inserts: NinjaPassInsert[] = [];
    const logs: Readonly<Record<string, unknown>>[] = [];
    const passStore = createPassStore({
      notBeforeMs: () => null,
      independentRate: null,
      store: {
        insertPass: async (r) => {
          inserts.push(r);
          return Promise.resolve({ ok: true, value: { id: 4 } });
        },
        newest: () => ({ ok: true, value: history }),
      },
      clock: { now: () => MONO_MS },
      wallMs: () => WALL_MS,
      onStored: () => undefined,
      onHeld: () => undefined,
      logger: { info: (f) => logs.push(f), warn: (f) => logs.push(f) },
    });
    const body = readFixture(CURRENCY);
    const overview = parseJson(body, NinjaExchangeOverviewSchema, 'Currency');
    if (!overview.ok) {
      throw new Error('the Currency fixture does not parse');
    }
    const ref = { file: 'archive/poe2/ninja/2026-10-31.jsonl', offset: 0, length: body.length };
    passStore.submit(
      {
        league: LEAGUE,
        answers: [{ type: 'Currency', body, overview: overview.value, ref, wallMs: WALL_MS }],
        missing: [],
      },
      MONO_MS,
    );
    await Promise.resolve();
    const prices = parseJson(inserts[0]?.prices ?? '', NinjaPriceTableSchema, 'prices');
    expect(prices.ok && prices.value.core).toEqual({ chaos: { raw: 10.67, bound: 1 } });
    expect(inserts[0]?.divine_chaos).toBe(1);

    const unreadable = harness({ ...row(9, WALL_MS - 60_000), prices: '{}' });
    expect(unreadable.runtime.view(LEAGUE)).toMatchObject({
      kind: 'missing',
      reason: 'unreadable',
    });
  });

  it("uniquesAgeOf answers the served row's age when it read a unique type, null for a held or missing view, with 0 store calls", () => {
    const withUnique = harness({
      ...row(5, WALL_MS - 61_000),
      prices: JSON.stringify({
        ...tableOf([...NINJA_EXCHANGE_TYPES]),
        readTypes: [...NINJA_EXCHANGE_TYPES, 'UniqueWeapons'],
      }),
    });
    const reads = withUnique.storeReads();
    expect(withUnique.runtime.uniquesAgeOf(LEAGUE)).toBe(61_000);
    expect(withUnique.storeReads()).toBe(reads);
    expect(withUnique.runNows).toStrictEqual([]);
    expect(withUnique.runtime.state.lastReadMonoMs(LEAGUE)).toBeNull();

    const exchangeOnly = harness(row(6, WALL_MS - 60_000));
    expect(exchangeOnly.runtime.uniquesAgeOf(LEAGUE)).toBeNull();

    const none = harness(null);
    expect(none.runtime.uniquesAgeOf(LEAGUE)).toBeNull();
    expect(none.runNows).toStrictEqual([]);

    const held = harness(null);
    held.runtime.onHeld({
      league: LEAGUE,
      downloadedMs: WALL_MS - 1_000,
      table: { ...tableOf(['Currency']), readTypes: ['Currency', 'UniqueWeapons'] },
    });
    expect(held.runtime.uniquesAgeOf(LEAGUE)).toBeNull();
    expect(held.storeReads()).toBe(1);
  });
});
