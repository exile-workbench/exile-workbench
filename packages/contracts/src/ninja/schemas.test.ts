// @layer unit. S8 R1: the 15 exchange types in table order, the loose overview over the recorded Currency body, the strict pass and price table.
// S17 R1, R5, R25: the 23-type table, the v2 pass with a stash overview, the v2 table, and v1 still read.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseJson, parseWith } from '../common/parse.ts';
import { NINJA_EXCHANGE_TYPES, NinjaExchangeTypeSchema } from './exchange-type.ts';
import { NinjaExchangeOverviewSchema } from './overview.ts';
import { NinjaPassSchema } from './pass.ts';
import { NinjaPriceTableSchema, upgradeTable } from './price-table.ts';
import { NinjaStashOverviewSchema } from './stash-overview.ts';
import {
  NINJA_TYPES,
  NINJA_UNIQUE_TYPES,
  NinjaUniqueTypeSchema,
  isUniqueType,
} from './unique-type.ts';

const CURRENCY = 'packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json';
const FLASKS = 'packages/contracts/fixtures/ninja/stash-overview.json';
const PASS_V1 = 'packages/contracts/fixtures/ninja/pass.json';
const TABLE_V1 = 'packages/contracts/fixtures/ninja/price-table.json';
const TABLE_V2 = 'packages/contracts/fixtures/ninja/price-table-v2.json';

const UNIQUE_ORDER = [
  'UniqueWeapons',
  'UniqueArmours',
  'UniqueAccessories',
  'UniqueFlasks',
  'UniqueCharms',
  'UniqueJewels',
  'UniqueSanctumRelics',
  'UniqueTablets',
] as const;

const TABLE_ORDER = [
  'Currency',
  'Fragments',
  'Abyss',
  'UncutGems',
  'LineageSupportGems',
  'Essences',
  'SoulCores',
  'Idols',
  'Runes',
  'Ritual',
  'Expedition',
  'Delirium',
  'Breach',
  'Verisium',
  'Forgemarks',
] as const;

const overview = {
  core: { primary: 'divine', rates: { chaos: 10.67, exalted: 761.1 } },
  lines: [],
} as const;

const pass = {
  v: 1,
  source: 'poe.ninja/poe2/api/economy/exchange/current/overview',
  league: 'Forbidden Rites',
  firstDownloadMs: 1_760_000_000_000,
  overviews: [
    { type: 'Currency', overview },
    { type: 'Fragments', overview: { lines: [] } },
  ],
  missing: ['Abyss'],
} as const;

const priceTable = {
  v: 1,
  divineChaos: 10.67,
  exaltedPerDivine: 761.1,
  exaltedChaos: 10.67 / 761.1,
  byTradeId: { alch: 0.05514256, chaos: 1, divine: 10.67, exalted: 10.67 / 761.1 },
  lines: {
    'Orb of Alchemy': { type: 'Currency', divines: 0.005168, chaos: 0.05514256, thin: false },
    'Uncut Skill Gem (Level 7)': {
      type: 'UncutGems',
      divines: 1,
      chaos: 10.67,
      thin: true,
      spike: { raw: 20, dearest: 1 },
    },
  },
  readTypes: ['Currency', 'UncutGems'],
  currencySha256: 'e'.repeat(64),
} as const;

describe('ninja schemas', () => {
  it('NinjaExchangeType lists the 15 types in table order, the recorded Currency overview parses loose, and NinjaPass and NinjaPriceTable reject an unknown member', () => {
    expect(NINJA_EXCHANGE_TYPES).toEqual(TABLE_ORDER);
    expect(NINJA_EXCHANGE_TYPES[0]).toBe('Currency');
    for (const type of TABLE_ORDER) {
      expect(NinjaExchangeTypeSchema.safeParse(type).success).toBe(true);
    }
    expect(NinjaExchangeTypeSchema.safeParse('UniqueWeapon').success).toBe(false);

    const currency = parseJson(readFixture(CURRENCY), NinjaExchangeOverviewSchema, 'Currency');
    expect(currency.ok).toBe(true);
    if (currency.ok) {
      expect(currency.value.core?.primary).toBe('divine');
      expect(currency.value.core?.rates).toEqual({ exalted: 761.1, chaos: 10.67 });
      expect(currency.value.lines.length).toBeGreaterThan(0);
      // Loose: members the schema does not name (core.items[].image, lines[].maxVolumeCurrency) are kept.
      expect(currency.value.core?.items?.[0]?.['image']).toBeTypeOf('string');
    }
    expect(NinjaExchangeOverviewSchema.safeParse({ lines: [], extra: 1 }).success).toBe(true);
    expect(NinjaExchangeOverviewSchema.safeParse({ core: {} }).success).toBe(false);

    expect(parseWith(NinjaPassSchema, 'NinjaPass', pass).ok).toBe(true);
    expect(NinjaPassSchema.safeParse({ ...pass, extra: 1 }).success).toBe(false);
    expect(
      NinjaPassSchema.safeParse({ ...pass, overviews: [{ type: 'Currency', overview, extra: 1 }] })
        .success,
    ).toBe(false);
    expect(NinjaPassSchema.safeParse({ ...pass, missing: [] }).success).toBe(false);
    expect(
      NinjaPassSchema.safeParse({ ...pass, overviews: [...pass.overviews].reverse() }).success,
    ).toBe(false);

    expect(parseWith(NinjaPriceTableSchema, 'NinjaPriceTable', priceTable).ok).toBe(true);
    expect(NinjaPriceTableSchema.safeParse({ ...priceTable, extra: 1 }).success).toBe(false);
    expect(
      NinjaPriceTableSchema.safeParse({
        ...priceTable,
        lines: { a: { type: 'Currency', divines: 1, chaos: 1, thin: false, extra: 1 } },
      }).success,
    ).toBe(false);
    expect(NinjaPriceTableSchema.safeParse({ ...priceTable, v: 2 }).success).toBe(false);
    expect(
      NinjaPriceTableSchema.safeParse({
        ...priceTable,
        byTradeId: { chaos: 1, alch: 0.05514256, divine: 10.67, exalted: 10.67 / 761.1 },
      }).success,
    ).toBe(false);
    expect(
      NinjaPriceTableSchema.safeParse({ ...priceTable, byTradeId: { alch: 0.05, chaos: 1 } })
        .success,
    ).toBe(false);
  });

  it('NINJA_TYPES is the 15 exchange types in their order then the 8 unique types and NinjaUniqueType refuses Currency', () => {
    expect(NINJA_TYPES).toEqual([...TABLE_ORDER, ...UNIQUE_ORDER]);
    expect(NINJA_UNIQUE_TYPES).toEqual(UNIQUE_ORDER);
    for (const type of UNIQUE_ORDER) {
      expect(NinjaUniqueTypeSchema.safeParse(type).success).toBe(true);
      expect(isUniqueType(type)).toBe(true);
    }
    expect(NinjaUniqueTypeSchema.safeParse('Currency').success).toBe(false);
    expect(isUniqueType('Currency')).toBe(false);
    expect(isUniqueType('Verisium')).toBe(false);
  });

  it('a v2 pass with a UniqueFlasks stash overview parses, a unique type carrying an exchange overview with string ids still parses as loose, a type twice or out of NINJA_TYPES order refuses', () => {
    const flasks = parseJson(readFixture(FLASKS), NinjaStashOverviewSchema, 'UniqueFlasks');
    expect(flasks.ok).toBe(true);
    if (!flasks.ok) {
      return;
    }
    const v2 = {
      ...pass,
      v: 2,
      source: 'poe.ninja/poe2/api/economy',
      overviews: [...pass.overviews, { type: 'UniqueFlasks', overview: flasks.value }],
      missing: ['UniqueJewels'],
    };
    const parsed = parseWith(NinjaPassSchema, 'NinjaPass', v2);
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.value.v === 2) {
      expect(parsed.value.overviews[2]?.type).toBe('UniqueFlasks');
    }
    const exchangeBody = { lines: [{ id: 'olroths-resolve', primaryValue: 5 }] };
    expect(
      NinjaPassSchema.safeParse({
        ...v2,
        overviews: [...pass.overviews, { type: 'UniqueWeapons', overview: exchangeBody }],
      }).success,
    ).toBe(true);
    expect(
      NinjaPassSchema.safeParse({
        ...v2,
        overviews: [
          ...pass.overviews,
          { type: 'UniqueFlasks', overview: flasks.value },
          { type: 'UniqueFlasks', overview: flasks.value },
        ],
      }).success,
    ).toBe(false);
    expect(
      NinjaPassSchema.safeParse({
        ...v2,
        overviews: [{ type: 'UniqueFlasks', overview: flasks.value }, ...pass.overviews],
      }).success,
    ).toBe(false);
    // A v2 pass keeps the v2 source: the v1 source with v 2 refuses.
    expect(NinjaPassSchema.safeParse({ ...pass, v: 2 }).success).toBe(false);
  });

  it('the v1 pass and table fixtures still parse, a v2 table with an empty uniques array or a core bound of 0 refuses, upgradeTable of the v1 table equals it with v 2 and uniques {}', () => {
    const v1Pass = parseJson(readFixture(PASS_V1), NinjaPassSchema, 'NinjaPass');
    expect(v1Pass.ok && v1Pass.value.v).toBe(1);
    const v1Table = parseJson(readFixture(TABLE_V1), NinjaPriceTableSchema, 'NinjaPriceTable');
    expect(v1Table.ok).toBe(true);
    const v2Table = parseJson(readFixture(TABLE_V2), NinjaPriceTableSchema, 'NinjaPriceTable');
    expect(v2Table.ok).toBe(true);

    const upgraded = { ...priceTable, v: 2, uniques: {} };
    expect(upgradeTable(priceTable)).toEqual(upgraded);
    const read = parseWith(NinjaPriceTableSchema, 'NinjaPriceTable', priceTable);
    expect(read.ok && read.value).toEqual(upgraded);

    const line = {
      type: 'UniqueFlasks',
      variant: null,
      divines: 5,
      chaos: 53.35,
      listingCount: 472,
      thin: false,
    } as const;
    const v2 = { ...upgraded, readTypes: ['Currency', 'UniqueFlasks'], uniques: { a: [line] } };
    expect(NinjaPriceTableSchema.safeParse(v2).success).toBe(true);
    expect(NinjaPriceTableSchema.safeParse({ ...v2, uniques: { a: [] } }).success).toBe(false);
    expect(
      NinjaPriceTableSchema.safeParse({
        ...v2,
        core: { chaos: { raw: 107, bound: 10.67 } },
      }).success,
    ).toBe(true);
    expect(
      NinjaPriceTableSchema.safeParse({ ...v2, core: { chaos: { raw: 107, bound: 0 } } }).success,
    ).toBe(false);
    expect(
      NinjaPriceTableSchema.safeParse({
        ...v2,
        byTradeId: { ...v2.byTradeId, divine: 11 },
      }).success,
    ).toBe(false);
    expect(
      NinjaPriceTableSchema.safeParse({ ...v2, uniques: { a: [{ ...line, listingCount: 1.5 }] } })
        .success,
    ).toBe(false);
  });
});
