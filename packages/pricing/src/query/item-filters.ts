// The item-level members of a search body (S4 R4): `Poe2TradeRequest.cs:135-210`, in the order it writes them.
import type { Result } from '@exile-workbench/contracts';
import type { PricingInput } from '../types.ts';
import { categoryTradeId } from './categories.ts';

type Filters = PricingInput['filters'];
type Trade = PricingInput['trade'];

type Member = Readonly<Record<string, unknown>>;

/** `query.filters` groups, each `{ filters: { <key>: <member> } }`, in write order. */
type FilterGroups = Readonly<
  Record<string, { readonly filters: Readonly<Record<string, Member>> }>
>;

export type ItemMembers = {
  readonly name?: string;
  readonly type?: string;
  readonly filters: FilterGroups;
};

export type NotPorted = { readonly kind: 'not-ported'; readonly error: string };

type Row = readonly [group: string, key: string, member: Member];

// JavaScript truthiness of the C# `Js.Truthy` reads: null, '' and 0 are false.
const truthy = (value: string | null): value is string => value !== null && value !== '';
const truthyNumber = (value: number | null): value is number =>
  value !== null && value !== 0 && !Number.isNaN(value);

const firstTruthy = (a: string | null, b: string | null): string | null => {
  if (truthy(a)) {
    return a;
  }
  return truthy(b) ? b : null;
};

type Enabled = { readonly min: number | null; readonly disabled: boolean } | null;
const enabledMin = (filter: Enabled): number | null =>
  filter === null || filter.disabled ? null : filter.min;

const tradeRows = (trade: Trade): Row[] => {
  const rows: Row[] = [];
  if (truthy(trade.currency)) {
    rows.push(['trade_filters', 'price', { option: trade.currency }]);
  }
  // No merchant condition, unlike the PoE1 body (EE2 pathofexile-trade.ts:601-607).
  if (trade.collapse === 'api') {
    rows.push(['trade_filters', 'collapse', { option: 'true' }]);
  }
  if (truthy(trade.listed)) {
    rows.push(['trade_filters', 'indexed', { option: trade.listed }]);
  }
  return rows;
};

const levelRows = (filters: Filters): Row[] => {
  const { itemLevel } = filters;
  const rows: Row[] = [];
  // The item level is a type filter on trade2 (EE2 pathofexile-trade.ts:655-668).
  if (itemLevel !== null && !itemLevel.disabled) {
    const { value, max } = itemLevel;
    rows.push(['type_filters', 'ilvl', truthyNumber(max) ? { min: value, max } : { min: value }]);
  }
  const quality = enabledMin(filters.quality);
  if (quality !== null) {
    rows.push(['type_filters', 'quality', { min: quality }]);
  }
  const sockets = enabledMin(filters.augmentSockets);
  if (sockets !== null) {
    rows.push(['equipment_filters', 'rune_sockets', { min: sockets }]);
  }
  // A waystone's own tier, both ends (`Poe2TradeRequest.cs:205-210`).
  const tier = enabledMin(filters.mapTier);
  if (tier !== null) {
    rows.push(['map_filters', 'map_tier', { min: tier, max: tier }]);
  }
  return [...rows, ...gemRows(filters)];
};

/** A misc filter's minimum, and its maximum only when set. */
const rangeRows = (key: string, range: Filters['gemLevel']): Row[] => {
  const min = enabledMin(range ?? null);
  if (range === undefined || min === null) {
    return [];
  }
  return [['misc_filters', key, truthyNumber(range.max) ? { min, max: range.max } : { min }]];
};

// A gem's level and socket count, misc filters before the flags (EE2 pathofexile-trade.ts:735-756).
const gemRows = (filters: Filters): Row[] => {
  const rows = rangeRows('gem_level', filters.gemLevel);
  const sockets = enabledMin(filters.gemSockets ?? null);
  if (sockets !== null) {
    rows.push(['misc_filters', 'gem_sockets', { min: sockets }]);
  }
  // A trial coin's area level, a misc filter on trade2 (EE2 pathofexile-trade.ts:758-773).
  return [...rows, ...rangeRows('area_level', filters.areaLevel)];
};

const group = (rows: readonly Row[]): FilterGroups => {
  const groups = new Map<string, [string, Member][]>();
  for (const [name, key, member] of rows) {
    groups.set(name, [...(groups.get(name) ?? []), [key, member]]);
  }
  return Object.fromEntries(
    [...groups].map(([name, members]) => [name, { filters: Object.fromEntries(members) }]),
  );
};

/**
 * `query.name`, `query.type` and the trade, type, equipment and map filter groups. The active search is the
 * relaxed one when present and enabled, else the exact one. An unknown category is `not-ported`.
 */
export const itemFilters = (item: Filters, trade: Trade): Result<ItemMembers, NotPorted> => {
  const active =
    item.searchRelaxed !== null && !item.searchRelaxed.disabled
      ? item.searchRelaxed
      : item.searchExact;
  const name = firstTruthy(active.nameTrade, active.name);
  const type = firstTruthy(active.baseTypeTrade, active.baseType);
  const rows = tradeRows(trade);
  if (truthy(active.category)) {
    const categoryId = categoryTradeId(active.category);
    if (categoryId === null) {
      return {
        ok: false,
        error: { kind: 'not-ported', error: `Invalid category: ${active.category}` },
      };
    }
    rows.push(['type_filters', 'category', { option: categoryId }]);
  }
  if (item.rarity !== null) {
    rows.push(['type_filters', 'rarity', { option: item.rarity }]);
  }
  return {
    ok: true,
    value: {
      ...(name === null ? {} : { name }),
      ...(type === null ? {} : { type }),
      filters: group([...rows, ...levelRows(item)]),
    },
  };
};
