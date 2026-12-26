// @layer unit. S4 Task 11 (R2, R2a, R37, R43 / AC2, AC3, AC7): the refusals before the first search, then rung 0.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { RateTable } from '../ninja/types.ts';
import { poe1Policy } from '../policy/poe1.ts';
import { buildQuery } from '../query/build-query.ts';
import type { PricingInput, PricingRefusal, StatFilter } from '../types.ts';
import { preflight } from './preflight.ts';

const FROM = { source: 'held', downloadedMs: 0, bodySha256: '0'.repeat(64) } as const;

const tableOf = (rates: Readonly<Record<string, number>>): RateTable => {
  const byCurrency = new Map(Object.entries(rates));
  return { rateOf: (currency) => byCurrency.get(currency) ?? null, from: FROM };
};

const RATES = tableOf({ divine: 400, exalted: 2 });

type StatSpec = {
  readonly tradeId: string;
  readonly hidden?: boolean;
  readonly disabled?: boolean;
};

const statOf = (spec: StatSpec): StatFilter => ({
  tradeIds: spec.tradeId === '' ? [] : [spec.tradeId],
  text: spec.tradeId,
  statRef: '+# to maximum Life',
  tag: 'explicit',
  roll: { min: 50, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
  option: null,
  sourceTiers: [1],
  hidden: spec.hidden ?? false,
  disabled: spec.disabled ?? false,
});

const LIFE = statOf({ tradeId: 'explicit.stat_3299347043' });

type InputSpec = {
  readonly mode?: PricingInput['mode'];
  readonly category?: string;
  readonly stats?: readonly StatFilter[];
};

const inputOf = (spec: InputSpec): PricingInput => {
  const category = spec.category ?? 'Ring';
  return {
    game: 'poe2',
    league: LeagueIdSchema.parse('Standard'),
    mode: spec.mode ?? 'ladder',
    fallbackWithoutStats: false,
    item: {
      rarity: 'Rare',
      category,
      itemClass: 'Rings',
      name: null,
      baseType: 'Ruby Ring',
      stackSize: null,
    },
    filters: {
      searchExact: {
        name: null,
        nameTrade: null,
        baseType: null,
        baseTypeTrade: null,
        category,
        disabled: false,
      },
      searchRelaxed: null,
      rarity: 'nonunique',
      itemLevel: null,
      quality: null,
      augmentSockets: null,
      mapTier: null,
      unidentified: { value: false, disabled: false },
      corrupted: { value: false, exact: false },
      mirrored: null,
      fractured: null,
    },
    trade: { collapse: 'api', currency: null, listed: null },
    stats: spec.stats ?? [LIFE],
    excludeListingIds: [],
    exchange: null,
  };
};

const refusalOf = (input: PricingInput, ctx: Parameters<typeof preflight>[1]): PricingRefusal => {
  const result = preflight(input, ctx);
  if (result.ok) {
    throw new Error(`expected a refusal, got rung 0 ${result.value.text}`);
  }
  return result.error;
};

const NOTHING_SPENT = { spend: { searches: 0, fetches: 0 }, steps: [] } as const;

describe('preflight', () => {
  it('a null exalted rate refuses no-rates naming exalted with 0 searches and 0 commands', () => {
    const refusal = refusalOf(inputOf({}), {
      rates: tableOf({ divine: 400 }),
      storeWritable: true,
    });

    expect(refusal).toMatchObject({ kind: 'no-rates', retryAfterMs: null, ...NOTHING_SPENT });
    expect(refusal.error).toContain('(exalted)');
    expect(refusal.error).not.toContain('divine');
  });

  it('a null table names both ids, and a zero or negative rate names its id, in exact mode too', () => {
    const ok = { storeWritable: true } as const;

    expect(refusalOf(inputOf({}), { ...ok, rates: null }).error).toBe(
      'no fresh poe2 rates (divine, exalted): no servable PoE2 overview of the league',
    );
    expect(
      refusalOf(inputOf({ mode: 'exact' }), { ...ok, rates: tableOf({ divine: 0, exalted: 2 }) }),
    ).toMatchObject({ kind: 'no-rates', ...NOTHING_SPENT });
    expect(
      refusalOf(inputOf({}), { ...ok, rates: tableOf({ divine: 400, exalted: -1 }) }).error,
    ).toContain('(exalted)');
    expect(
      refusalOf(inputOf({}), { ...ok, rates: tableOf({ divine: Number.NaN, exalted: 2 }) }).error,
    ).toContain('(divine)');
  });

  it('the PoE1 policy with no rate table refuses no-rates divine worded for PoE1, never PoE2', () => {
    const refusal = preflight(
      { ...inputOf({}), game: 'poe1' },
      { rates: null, storeWritable: true },
      poe1Policy,
    );

    expect(refusal.ok ? null : refusal.error.error).toBe(
      'no fresh poe1 rates (divine): no servable PoE1 overview of the league',
    );
  });

  it('storeWritable false refuses store-unavailable with 0 commands', () => {
    const refusal = refusalOf(inputOf({}), { rates: RATES, storeWritable: false });

    expect(refusal).toEqual({
      kind: 'store-unavailable',
      error: 'the poe2 archive is unavailable',
      retryAfterMs: null,
      ...NOTHING_SPENT,
    });
  });

  it("a category outside the 33-row table and an item. row outside R4's lists refuse not-ported with 0 searches", () => {
    const ctx = { rates: RATES, storeWritable: true } as const;

    expect(refusalOf(inputOf({ category: 'ExpeditionLogbook' }), ctx)).toMatchObject({
      kind: 'not-ported',
      retryAfterMs: null,
      ...NOTHING_SPENT,
    });
    const unported = statOf({ tradeId: 'item.not_a_ported_row' });
    expect(refusalOf(inputOf({ stats: [LIFE, unported] }), ctx)).toMatchObject({
      kind: 'not-ported',
      error: 'createTradeRequest: item.not_a_ported_row is not ported',
      ...NOTHING_SPENT,
    });
  });

  it('a ladder input with no shown, enabled stat with a trade id refuses no-searchable-stat, exact mode builds without one', () => {
    const ctx = { rates: RATES, storeWritable: true } as const;
    const unsendable = [
      statOf({ tradeId: 'explicit.stat_1', hidden: true }),
      statOf({ tradeId: 'explicit.stat_2', disabled: true }),
      statOf({ tradeId: '' }),
    ];

    expect(refusalOf(inputOf({ stats: unsendable }), ctx)).toEqual({
      kind: 'no-searchable-stat',
      error: 'no stat the ladder can search',
      retryAfterMs: null,
      ...NOTHING_SPENT,
    });
    expect(preflight(inputOf({ mode: 'exact', stats: [] }), ctx).ok).toBe(true);
  });

  it('checks rates first, then the store, then the stats', () => {
    const noStats = inputOf({ stats: [] });

    expect(refusalOf(noStats, { rates: null, storeWritable: false }).kind).toBe('no-rates');
    expect(refusalOf(noStats, { rates: RATES, storeWritable: false }).kind).toBe(
      'store-unavailable',
    );
  });

  it('answers rung 0: the body of every enabled stat at its rolled bounds', () => {
    const off = statOf({ tradeId: 'explicit.stat_2', disabled: true });
    const input = inputOf({ stats: [LIFE, off] });

    expect(preflight(input, { rates: RATES, storeWritable: true })).toEqual(
      buildQuery(input, [LIFE]),
    );
  });
});
