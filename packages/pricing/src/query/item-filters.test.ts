// @layer unit. S4 Task 7 (R4): name, type and the trade, type, equipment and map filter groups,
// `Poe2TradeRequest.cs:135-210`.
import { CurrencyIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { PricingInput } from '../types.ts';
import { itemFilters } from './item-filters.ts';

type Filters = PricingInput['filters'];
type Trade = PricingInput['trade'];
type Search = Filters['searchExact'];

const search = (over: Partial<Search> = {}): Search => ({
  name: null,
  nameTrade: null,
  baseType: null,
  baseTypeTrade: null,
  category: 'Ring',
  disabled: false,
  ...over,
});

const filters = (over: Partial<Filters> = {}): Filters => ({
  searchExact: search(),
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
  ...over,
});

const noTrade = { collapse: null, currency: null, listed: null } as const satisfies Trade;

const valueOf = (input: Filters, trade: Trade = noTrade) => {
  const result = itemFilters(input, trade);
  if (!result.ok) {
    throw new Error(result.error.error);
  }
  return result.value;
};

describe('itemFilters', () => {
  it('writes every member in the old builder order', () => {
    const value = valueOf(
      filters({
        searchExact: search({ name: 'Doom Loop', baseType: 'Ruby Ring' }),
        itemLevel: { value: 80, max: 82, disabled: false },
        quality: { min: 20, max: null, disabled: false },
        augmentSockets: { min: 2, max: null, disabled: false },
        mapTier: { min: 15, max: 15, disabled: false },
      }),
      { collapse: 'api', currency: CurrencyIdSchema.parse('divine'), listed: '1day' },
    );
    expect(JSON.stringify(value)).toBe(
      JSON.stringify({
        name: 'Doom Loop',
        type: 'Ruby Ring',
        filters: {
          trade_filters: {
            filters: {
              price: { option: 'divine' },
              collapse: { option: 'true' },
              indexed: { option: '1day' },
            },
          },
          type_filters: {
            filters: {
              category: { option: 'accessory.ring' },
              rarity: { option: 'nonunique' },
              ilvl: { min: 80, max: 82 },
              quality: { min: 20 },
            },
          },
          equipment_filters: { filters: { rune_sockets: { min: 2 } } },
          map_filters: { filters: { map_tier: { min: 15, max: 15 } } },
        },
      }),
    );
  });

  it('reads the relaxed search when enabled, the trade names before the plain ones', () => {
    const relaxed = search({
      nameTrade: 'Trade Name',
      name: 'Name',
      baseTypeTrade: 'Trade Base',
      baseType: 'Base',
      category: 'Amulet',
    });
    expect(valueOf(filters({ searchRelaxed: relaxed }))).toMatchObject({
      name: 'Trade Name',
      type: 'Trade Base',
      filters: { type_filters: { filters: { category: { option: 'accessory.amulet' } } } },
    });
    const disabled = valueOf(filters({ searchRelaxed: { ...relaxed, disabled: true } }));
    expect(disabled).not.toHaveProperty('name');
    expect(disabled.filters['type_filters']?.filters['category']).toEqual({
      option: 'accessory.ring',
    });
    expect(valueOf(filters({ searchExact: search({ nameTrade: '', name: 'Plain' }) })).name).toBe(
      'Plain',
    );
  });

  it('leaves out disabled filters, an item level max of 0, an absent rarity and an empty category', () => {
    const value = valueOf(
      filters({
        searchExact: search({ category: '' }),
        rarity: null,
        itemLevel: { value: 75, max: 0, disabled: false },
        quality: { min: 20, max: null, disabled: true },
        augmentSockets: { min: 1, max: null, disabled: true },
        mapTier: { min: 16, max: 16, disabled: true },
      }),
      { collapse: 'app', currency: null, listed: '' },
    );
    expect(value).toEqual({ filters: { type_filters: { filters: { ilvl: { min: 75 } } } } });
    expect(
      valueOf(filters({ itemLevel: { value: 75, max: 80, disabled: true } })).filters[
        'type_filters'
      ]?.filters,
    ).not.toHaveProperty('ilvl');
  });

  it('refuses an unknown category as not-ported', () => {
    expect(itemFilters(filters({ searchExact: search({ category: 'Relic' }) }), noTrade)).toEqual({
      ok: false,
      error: { kind: 'not-ported', error: 'Invalid category: Relic' },
    });
  });
});
