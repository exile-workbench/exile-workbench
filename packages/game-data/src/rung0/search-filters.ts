// EE2's active-preset filters as the pricing run's PricingInput filters, the old door's per-path forms of them,
// and a waystone's property rows: pricingFilters, searchFiltersOf, exactFilters, exchangeFilters, waystoneRows.
import type { PricingInput } from '@exile-workbench/pricing';
import { z } from 'zod';
import type { ExchangeRecord } from './exchange.ts';
import type { PresetInput } from './preset-input.ts';
import { ee2StatsOf, selectRung0Stats } from './stat-selection.ts';

type Filters = PricingInput['filters'];
type Stat = PricingInput['stats'][number];

// #574: the waystone property rows its exact search sends as minimums at the item's own values.
const WAYSTONE_ROWS: readonly string[] = [
  'Revives Available: #',
  'Monster Pack Size: #',
  'Waystone Drop Chance: #%',
  'Map Item Rarity: #%',
  'Monster Rarity: #%',
  'Monster Effectiveness: #%',
] as const;

const Num = z.looseObject({ value: z.number(), max: z.number().optional(), disabled: z.boolean() });
const Search = z.looseObject({
  name: z.string().optional(),
  nameTrade: z.string().optional(),
  baseType: z.string().optional(),
  baseTypeTrade: z.string().optional(),
  category: z.string().optional(),
  disabled: z.boolean().optional(),
});
const Ee2FiltersSchema = z.looseObject({
  searchExact: Search,
  searchRelaxed: Search.optional(),
  rarity: z.looseObject({ value: z.string() }).optional(),
  itemLevel: Num.optional(),
  quality: Num.optional(),
  augmentSockets: Num.optional(),
  mapTier: Num.optional(),
  // EE2 createGemFilters: a gem with no Level line (a support gem) gets a level filter with no value.
  gemLevel: Num.extend({ value: z.number().optional() }).optional(),
  socketNumber: Num.optional(),
  unidentified: z.looseObject({ value: z.boolean(), disabled: z.boolean() }).optional(),
  unidentifiedTier: z.looseObject({ value: z.number() }).optional(),
  corrupted: z
    .looseObject({
      value: z.boolean(),
      exact: z.boolean().optional(),
      twice: z.boolean().optional(),
    })
    .optional(),
  mirrored: z.looseObject({ disabled: z.boolean() }).optional(),
  fractured: z.looseObject({ value: z.boolean() }).optional(),
});

const searchOf = (s: z.infer<typeof Search>) => ({
  name: s.name ?? null,
  nameTrade: s.nameTrade ?? null,
  baseType: s.baseType ?? null,
  baseTypeTrade: s.baseTypeTrade ?? null,
  category: s.category ?? null,
  disabled: s.disabled ?? false,
});

const minMax = (n: z.infer<typeof Num> | undefined) =>
  n === undefined ? null : { min: n.value, max: n.max ?? null, disabled: n.disabled };

/**
 * A copy with `Unidentified (Tier N)` gets EE2's `unidentifiedTier` instead of `unidentified`
 * (create-item-filters.ts:443-454) and is searched as unidentified. `disabled` reads only
 * in `exactFilters`, where a unique's untiered `false` gives the same search: its item level is
 * never a disabled filter (:378-411).
 */
const unidentifiedOf = (f: z.infer<typeof Ee2FiltersSchema>): Filters['unidentified'] => {
  if (f.unidentified !== undefined) {
    return f.unidentified;
  }
  return { value: f.unidentifiedTier !== undefined, disabled: f.unidentifiedTier !== undefined };
};

/** A gem's level and socket filters, members only when EE2 built them (any other item's filters and hash stay as they were); a level with no value filters nothing (EE2 writes `gem_level: {}`). */
const gemOf = (f: z.infer<typeof Ee2FiltersSchema>): Pick<Filters, 'gemLevel' | 'gemSockets'> => {
  const level = f.gemLevel;
  const sockets = minMax(f.socketNumber);
  return {
    ...(level?.value === undefined
      ? {}
      : { gemLevel: { min: level.value, max: level.max ?? null, disabled: level.disabled } }),
    ...(sockets === null ? {} : { gemSockets: sockets }),
  };
};

/** EE2's ItemFilters as the pricing run reads them; an absent member is null, an absent identified state false. */
export const pricingFilters = (raw: unknown): Filters => {
  const parsed = Ee2FiltersSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('ee2 preset: the filters have an unknown shape', { cause: parsed.error });
  }
  const f = parsed.data;
  const level = f.itemLevel;
  return {
    searchExact: searchOf(f.searchExact),
    searchRelaxed: f.searchRelaxed === undefined ? null : searchOf(f.searchRelaxed),
    rarity: f.rarity?.value ?? null,
    itemLevel:
      level === undefined
        ? null
        : { value: level.value, max: level.max ?? null, disabled: level.disabled },
    quality: minMax(f.quality),
    augmentSockets: minMax(f.augmentSockets),
    mapTier: minMax(f.mapTier),
    ...gemOf(f),
    unidentified: unidentifiedOf(f),
    corrupted:
      f.corrupted === undefined
        ? null
        : {
            value: f.corrupted.value,
            exact: f.corrupted.exact ?? false,
            ...(f.corrupted.value ? { twice: f.corrupted.twice ?? false } : {}),
          },
    mirrored: f.mirrored ?? null,
    fractured: f.fractured?.value ?? null,
  };
};

/** The ladder's `searchFiltersOf` (old `Rung0.SearchFiltersOf`): the identified state switched on. */
export const searchFiltersOf = (f: Filters): Filters => ({
  ...f,
  unidentified: { value: f.unidentified.value, disabled: false },
});

/** `EXACT_RARITY`: a non-unique is asked at its own rarity. */
const ownRarity = (rarity: string): string | null =>
  (({ Normal: 'normal', Magic: 'magic', Rare: 'rare' }) as const)[rarity] ?? null;

/** `exactSearchFilters` (old `ExactFilters.Of`): the relaxed category off, an unidentified copy's state and item level on, a non-unique at its own rarity, a corrupted copy among corrupted ones. */
export const exactFilters = (f: Filters, rarity: string): Filters => {
  const unid = f.unidentified.value && f.unidentified.disabled;
  const own = ownRarity(rarity);
  return {
    ...f,
    searchRelaxed:
      f.searchRelaxed !== null && !f.searchRelaxed.disabled
        ? { ...f.searchRelaxed, disabled: true }
        : f.searchRelaxed,
    unidentified: unid ? { value: true, disabled: false } : f.unidentified,
    itemLevel:
      unid && f.itemLevel !== null && f.itemLevel.disabled
        ? { ...f.itemLevel, disabled: false }
        : f.itemLevel,
    rarity: own !== null && f.rarity !== null ? own : f.rarity,
    corrupted:
      f.corrupted !== null && f.corrupted.value && !f.corrupted.exact
        ? { ...f.corrupted, exact: true }
        : f.corrupted,
  };
};

/** An exchange copy's filters: the old door built no item search for it, the pricing run reads only its identified state; the type names the record. */
export const exchangeFilters = (exchange: ExchangeRecord): Filters =>
  pricingFilters({ searchExact: { baseType: exchange.refName } });

const RowValueSchema = z.looseObject({ roll: z.looseObject({ value: z.number() }).optional() });

/** The waystone's property rows sent (old `Poe2Rung0Pipeline.Waystone`): each at least the item's own value, no maximum, shown and ticked. */
export const waystoneRows = (preset: PresetInput): Stat[] => {
  const rows = ee2StatsOf(preset.presetStats);
  if (!rows.ok) {
    return [];
  }
  return rows.value.flatMap((row, index) => {
    if (row.tag !== 'property' || !WAYSTONE_ROWS.includes(row.statRef)) {
      return [];
    }
    const own = RowValueSchema.parse(preset.presetStats[index]).roll?.value ?? null;
    const [sent] = selectRung0Stats([{ ...row, hidden: undefined, disabled: false }]);
    return sent === undefined || sent.roll === null
      ? []
      : [{ ...sent, roll: { ...sent.roll, min: own, max: null } }];
  });
};
