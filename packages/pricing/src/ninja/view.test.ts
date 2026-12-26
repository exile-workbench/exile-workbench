// @layer unit. S8 Task 7 (R15, AC16, AC17): the view from the newest stored pass, the held Currency body and the fill.
import {
  LeagueIdSchema,
  NINJA_EXCHANGE_TYPES,
  NinjaPriceTableSchema,
  type NinjaExchangeType,
  type NinjaPriceTable,
  type RatesFrom,
} from '@exile-workbench/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ExchangePart, ExchangeRefusal, NinjaView } from './types.ts';
import { buildNinjaView } from './view.ts';

const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const WALL_MS = 1_800_000_000_000;
const SHA = 'e36aedc27fe80e8dd151923d12b4422ad8a89b23d4938d9cf3e097f64f2c02e1';
const ROW_ID = 42;
const IDLE = { state: 'idle', waitMs: null } as const;

const table = (readTypes: NinjaExchangeType[]): NinjaPriceTable =>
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

const ALL_READ = table([...NINJA_EXCHANGE_TYPES]);

const view = (over: Partial<Parameters<typeof buildNinjaView>[0]>): NinjaView =>
  buildNinjaView({
    league: LEAGUE,
    newestRow: null,
    heldCurrency: null,
    enabled: true,
    storeReason: null,
    fill: IDLE,
    wallMs: WALL_MS,
    ...over,
  });

const rowAged = (ageMs: number, rowTable: NinjaPriceTable | null = ALL_READ): NinjaView =>
  view({ newestRow: { id: ROW_ID, firstDownloadMs: WALL_MS - ageMs, table: rowTable } });

const reasonOf = (v: NinjaView): string => (v.kind === 'missing' ? v.reason : 'ready');

describe('view', () => {
  // S16 A16 (PoE2 1.0, 11.12.2026): a pass of the league name downloaded before the game's league epoch is not servable.
  it('A16: a stored pass or a held Currency downloaded before the league epoch is not servable (too-old, or no-pass with no stored row); at or after it, ready', () => {
    const row = { id: ROW_ID, firstDownloadMs: WALL_MS - 60_000, table: ALL_READ };
    const held = { downloadedMs: WALL_MS - 60_000, table: ALL_READ };
    expect(reasonOf(view({ newestRow: row, notBeforeMs: WALL_MS - 59_999 }))).toBe('too-old');
    expect(reasonOf(view({ heldCurrency: held, notBeforeMs: WALL_MS - 59_999 }))).toBe('no-pass');
    expect(reasonOf(view({ newestRow: row, notBeforeMs: WALL_MS - 60_000 }))).toBe('ready');
    expect(reasonOf(view({ newestRow: row, notBeforeMs: null }))).toBe('ready');
  });

  it('a pass 10799999 ms old is ready with refreshDue, 10800000 ms is missing too-old, a row 60001 ms ahead of the wall clock is not servable', () => {
    expect(rowAged(10_799_999)).toEqual({
      kind: 'ready',
      league: LEAGUE,
      table: ALL_READ,
      from: {
        source: 'archived',
        downloadedMs: WALL_MS - 10_799_999,
        bodySha256: SHA,
        overviewId: ROW_ID,
      },
      ageMs: 10_799_999,
      refreshDue: true,
      missingTypes: [],
    });
    expect(rowAged(10_800_000)).toEqual({
      kind: 'missing',
      league: LEAGUE,
      reason: 'too-old',
      fill: 'idle',
      fillWaitMs: null,
      storeReason: null,
    });
    // refreshDue from 3600000 ms.
    expect(rowAged(3_599_999)).toMatchObject({ kind: 'ready', refreshDue: false });
    expect(rowAged(3_600_000)).toMatchObject({ kind: 'ready', refreshDue: true });
    // Future rows: 60000 ms ahead is servable, 60001 ms is no servable pass.
    expect(rowAged(-60_000)).toMatchObject({ kind: 'ready', ageMs: -60_000 });
    expect(reasonOf(rowAged(-60_001))).toBe('no-pass');
    // A row that read fewer types names the rest.
    expect(rowAged(0, table(['Currency', 'Runes']))).toMatchObject({
      missingTypes: NINJA_EXCHANGE_TYPES.filter((t) => t !== 'Currency' && t !== 'Runes'),
    });
  });

  it('no stored pass and a Currency-only pass under way is ready held with no overviewId and the 14 other types in missingTypes', () => {
    const held = view({
      heldCurrency: { downloadedMs: WALL_MS - 1000, table: table(['Currency']) },
    });
    expect(held.kind).toBe('ready');
    if (held.kind !== 'ready') {
      return;
    }
    expect(held.from).toStrictEqual({
      source: 'held',
      downloadedMs: WALL_MS - 1000,
      bodySha256: SHA,
    });
    expect('overviewId' in held.from).toBe(false);
    expect(held.missingTypes).toEqual(NINJA_EXCHANGE_TYPES.filter((t) => t !== 'Currency'));
    expect(held.missingTypes).toHaveLength(14);
    expect(held.ageMs).toBe(1000);
    expect(held.refreshDue).toBe(false);
    // A servable stored pass wins over held rates.
    const both = view({
      newestRow: { id: ROW_ID, firstDownloadMs: WALL_MS - 5000, table: ALL_READ },
      heldCurrency: { downloadedMs: WALL_MS - 1000, table: table(['Currency']) },
    });
    expect(both.kind === 'ready' && both.from.source).toBe('archived');
    // Held rates age on the wall clock like a row.
    const old = { downloadedMs: WALL_MS - 10_800_000, table: table(['Currency']) };
    expect(reasonOf(view({ heldCurrency: old }))).toBe('no-pass');
    const ahead = { downloadedMs: WALL_MS + 60_001, table: table(['Currency']) };
    expect(reasonOf(view({ heldCurrency: ahead }))).toBe('no-pass');
  });

  it('a missing view names the reason that applies and carries the fill and the store reason', () => {
    expect(view({ league: null })).toMatchObject({
      kind: 'missing',
      league: null,
      reason: 'no-league',
    });
    expect(
      view({ storeReason: 'connection refused', fill: { state: 'under-way', waitMs: 20_000 } }),
    ).toEqual({
      kind: 'missing',
      league: LEAGUE,
      reason: 'store-unavailable',
      fill: 'under-way',
      fillWaitMs: 20_000,
      storeReason: 'connection refused',
    });
    expect(reasonOf(view({ enabled: false }))).toBe('disabled');
    expect(
      reasonOf(
        view({
          enabled: false,
          newestRow: { id: 1, firstDownloadMs: WALL_MS - 10_800_000, table: ALL_READ },
        }),
      ),
    ).toBe('disabled');
    // R29: off still serves a stored pass.
    expect(
      view({ enabled: false, newestRow: { id: 1, firstDownloadMs: WALL_MS, table: ALL_READ } })
        .kind,
    ).toBe('ready');
    expect(reasonOf(rowAged(0, null))).toBe('unreadable');
    expect(reasonOf(view({}))).toBe('no-pass');
    // An unreadable row with held rates serves the held rates.
    const heldOverUnreadable = view({
      newestRow: { id: 1, firstDownloadMs: WALL_MS, table: null },
      heldCurrency: { downloadedMs: WALL_MS, table: table(['Currency']) },
    });
    expect(heldOverUnreadable.kind === 'ready' && heldOverUnreadable.from.source).toBe('held');
  });

  it('pins ExchangePart and ExchangeRefusal to the spec types block', () => {
    const from: RatesFrom = { source: 'held', downloadedMs: WALL_MS, bodySha256: SHA };
    const part = {
      status: 'ok',
      price: { amount: 3, currency: 'chaos' },
      divine: 0.3,
      rates: { divine: 10, exalted: 0.02 },
      ratesFrom: from,
      basis: 'exchange',
      warnings: [],
      stack: { size: 2, total: 6 },
      thin: true,
      spend: { searches: 0, fetches: 0 },
      comparables: 0,
    } satisfies ExchangePart;
    const refusals = [
      { reason: 'no-rates', missing: ['divine', 'exalted'], text: 'no fresh poe2 rates' },
      {
        reason: 'no-exchange-prices',
        types: ['Runes'],
        downloading: true,
        text: 'no poe.ninja Runes',
      },
      { reason: 'store-unavailable', text: 'the poe2 archive is unavailable' },
    ] satisfies ExchangeRefusal[];
    expectTypeOf<ExchangeRefusal['reason']>().toEqualTypeOf<
      'no-rates' | 'no-exchange-prices' | 'store-unavailable'
    >();
    expectTypeOf<ExchangePart['spend']>().toEqualTypeOf<{
      readonly searches: 0;
      readonly fetches: 0;
    }>();
    expect(part.spend).toEqual({ searches: 0, fetches: 0 });
    expect(refusals.map((r) => r.reason)).toEqual([
      'no-rates',
      'no-exchange-prices',
      'store-unavailable',
    ]);
  });
});
