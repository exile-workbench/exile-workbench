// The sent stat rows of a search body (S4 R4): `Poe2TradeRequest.cs:253-400`, in the order it writes them.
import type { Result } from '@exile-workbench/contracts';
import type { StatFilter } from '../types.ts';
import type { NotPorted } from './item-filters.ts';

type Roll = StatFilter['roll'];

/** A stat's `value`: an open end is left out. */
type MinMax = { readonly min?: number; readonly max?: number };

type StatEntry = { readonly id: string; readonly value: MinMax; readonly disabled: boolean };

type StatGroup =
  | {
      readonly type: 'count';
      readonly value: { readonly min: number; readonly max?: number };
      readonly disabled: boolean;
      readonly filters: readonly StatEntry[];
    }
  | { readonly type: 'not'; readonly filters: readonly { readonly id: string }[] };

/**
 * One dot-prop `PropSet` into `query.filters` (`<group>.filters.<key>.<end>`). A null value assigns `undefined`:
 * the path is created, the end is left out of the JSON.
 */
type FilterWrite = {
  readonly group: 'equipment_filters' | 'map_filters';
  readonly key: string;
  readonly end: 'min' | 'max';
  readonly value: number | null;
};

export type StatRows = {
  /** The `and` group's filters. */
  readonly and: readonly StatEntry[];
  /** The groups after the `and` group: the empty-modifier and `not` groups, then the `count` groups. */
  readonly groups: readonly StatGroup[];
  readonly filterWrites: readonly FilterWrite[];
};

// The property rows (`INTERNAL_TRADE_IDS`) and their `equipment_filters` key (`Poe2TradeRequest.cs:68-83`).
const EQUIPMENT_FILTER_OF = {
  'item.armour': 'ar',
  'item.evasion_rating': 'ev',
  'item.energy_shield': 'es',
  'item.runic_ward': 'ward',
  'item.block': 'block',
  'item.total_dps': 'dps',
  'item.physical_dps': 'pdps',
  'item.elemental_dps': 'edps',
  'item.crit': 'crit',
  'item.aps': 'aps',
  'item.spirit': 'spirit',
  'item.reload_time': 'reload_time',
} as const;

// The waystone property rows and their `map_filters` key (`Poe2TradeRequest.cs:85-96`).
const MAP_FILTER_OF = {
  'item.map_revives': 'map_revives',
  'item.map_pack_size': 'map_packsize',
  'item.map_magic_monsters': 'map_magic_monsters',
  'item.map_rare_monsters': 'map_rare_monsters',
  'item.map_drop_chance': 'map_bonus',
  'item.map_item_rarity': 'map_iir',
  'item.map_gold': 'map_gold',
} as const;

const EMPTY_MODIFIER_TRADE_ID = 'item.has_empty_modifier';
const ELEMENTAL_DPS_TRADE_ID = 'item.elemental_dps';

// The pseudo trade id of `# Empty Modifiers`, `# Empty Prefix Modifiers`, `# Empty Suffix Modifiers`, indexed by the
// row's option (`Poe2TradeRequest.cs:27-28, 324-326`): the old tables' rows of
// `poe2/renderer/public/data/en/stats.ndjson`.
const EMPTY_MODIFIER_IDS = [
  'pseudo.pseudo_number_of_empty_affix_mods',
  'pseudo.pseudo_number_of_empty_prefix_mods',
  'pseudo.pseudo_number_of_empty_suffix_mods',
] as const;

// Every trade id of `Adds # to # Fire|Cold|Lightning Damage`, in the old tables' order (`Poe2TradeRequest.cs:98-100,
// 351-359`, the same `stats.ndjson` rows).
const ADDED_ELEMENT_IDS = [
  [
    'explicit.stat_709508406',
    'fractured.stat_709508406',
    'enchant.stat_709508406',
    'rune.stat_709508406',
    'desecrated.stat_709508406',
    'crafted.stat_709508406',
  ],
  [
    'explicit.stat_1037193709',
    'fractured.stat_1037193709',
    'enchant.stat_1037193709',
    'rune.stat_1037193709',
    'desecrated.stat_1037193709',
    'crafted.stat_1037193709',
  ],
  [
    'explicit.stat_3336890334',
    'fractured.stat_3336890334',
    'enchant.stat_3336890334',
    'rune.stat_3336890334',
    'desecrated.stat_3336890334',
    'crafted.stat_3336890334',
  ],
] as const;

const lookup = (table: Readonly<Record<string, string>>, id: string): string | null =>
  Object.hasOwn(table, id) ? (table[id] ?? null) : null;

const notPorted = (error: string): { ok: false; error: NotPorted } => ({
  ok: false,
  error: { kind: 'not-ported', error: `createTradeRequest: ${error}` },
});

/** `getMinMax`: an inverted roll swaps and negates its ends (`Poe2TradeRequest.cs:383-400`). */
const minMaxOf = (roll: Roll): MinMax => {
  if (roll === null) {
    return {};
  }
  const sign = roll.tradeInvert ? -1 : 1;
  const a = roll.min === null ? null : roll.min * sign;
  const b = roll.max === null ? null : roll.max * sign;
  const [min, max] = roll.tradeInvert ? [b, a] : [a, b];
  return { ...(min === null ? {} : { min }), ...(max === null ? {} : { max }) };
};

/** `tradeIdToQuery`: an option is part of the id on trade2 (`id|option`, `Poe2TradeRequest.cs:369-372`). */
const entryOf = (id: string, stat: StatFilter): StatEntry => ({
  id: stat.option === null ? id : `${id}|${String(stat.option)}`,
  value: minMaxOf(stat.roll),
  disabled: stat.disabled,
});

/** The empty-modifier row as a `count` group over its pseudo stat (`Poe2TradeRequest.cs:316-337`). */
const emptyModifierGroup = (stat: StatFilter): Result<StatGroup, NotPorted> => {
  const { option } = stat;
  if (option === null) {
    return notPorted(`${EMPTY_MODIFIER_TRADE_ID} has no option`);
  }
  const id = Number.isInteger(option) ? EMPTY_MODIFIER_IDS[option] : undefined;
  if (id === undefined) {
    return notPorted(`no empty-modifier kind ${String(option)}`);
  }
  const filter = { id, value: minMaxOf(stat.roll), disabled: stat.disabled };
  return {
    ok: true,
    value: { type: 'count', value: { min: 1, max: 1 }, disabled: stat.disabled, filters: [filter] },
  };
};

/**
 * The elemental dps row's option names the element kept, the other two go in a `not` group; 0 (any) adds nothing
 * (`Poe2TradeRequest.cs:339-367`).
 */
const elementalNotGroup = (stat: StatFilter): Result<StatGroup | null, NotPorted> => {
  const { option } = stat;
  if (option === null) {
    return notPorted(`${ELEMENTAL_DPS_TRADE_ID} has no option`);
  }
  if (option === 0) {
    return { ok: true, value: null };
  }
  if (option !== 1 && option !== 2 && option !== 3) {
    return notPorted(`no elemental kind ${String(option)}`);
  }
  const excluded = ADDED_ELEMENT_IDS.filter((_, element) => element + 1 !== option).flat();
  return { ok: true, value: { type: 'not', filters: excluded.map((id) => ({ id })) } };
};

const propertyWrites = (
  group: FilterWrite['group'],
  key: string,
  stat: StatFilter,
): Result<FilterWrite[], NotPorted> => {
  const { roll } = stat;
  if (roll === null) {
    return notPorted(`${stat.tradeIds[0] ?? ''} has no roll`);
  }
  const min: FilterWrite = { group, key, end: 'min', value: roll.min };
  // A waystone row writes its minimum only (`Poe2TradeRequest.cs:270-275`).
  if (group === 'map_filters') {
    return { ok: true, value: [min] };
  }
  return { ok: true, value: [min, { group, key, end: 'max', value: roll.max }] };
};

/** Whether a row reaches the body: shown, selected and known to the trade site (`Poe2TradeRequest.cs:312-314`). */
export const isSent = (stat: StatFilter): boolean =>
  !stat.hidden && !stat.disabled && stat.tradeIds.length > 0;

type Rows = { and: StatEntry[]; groups: StatGroup[]; counts: StatGroup[]; writes: FilterWrite[] };

const addSpecial = (rows: Rows, stat: StatFilter, first: string): NotPorted | null => {
  if (first === EMPTY_MODIFIER_TRADE_ID) {
    const group = emptyModifierGroup(stat);
    if (!group.ok) {
      return group.error;
    }
    rows.groups.push(group.value);
    return null;
  }
  const equipmentKey = lookup(EQUIPMENT_FILTER_OF, first);
  const mapKey = lookup(MAP_FILTER_OF, first);
  if (equipmentKey === null && mapKey === null) {
    // INTERNAL_TRADE_IDS of a kind not ported (`Poe2TradeRequest.cs:276-280`).
    return notPorted(`${first} is not ported`).error;
  }
  const writes =
    equipmentKey === null
      ? propertyWrites('map_filters', mapKey ?? '', stat)
      : propertyWrites('equipment_filters', equipmentKey, stat);
  if (!writes.ok) {
    return writes.error;
  }
  rows.writes.push(...writes.value);
  if (first !== ELEMENTAL_DPS_TRADE_ID) {
    return null;
  }
  const not = elementalNotGroup(stat);
  if (!not.ok) {
    return not.error;
  }
  if (not.value !== null) {
    rows.groups.push(not.value);
  }
  return null;
};

/**
 * Every sent stat: a property, waystone or empty-modifier row by its first id, an ordinary stat in the `and` group,
 * a stat with several ids as a `count` group with `min: 1`. Any other `item.` row is `not-ported`.
 */
export const statRows = (activeStats: readonly StatFilter[]): Result<StatRows, NotPorted> => {
  const rows: Rows = { and: [], groups: [], counts: [], writes: [] };
  for (const stat of activeStats.filter((row) => isSent(row))) {
    const [first = '', ...rest] = stat.tradeIds;
    if (first.startsWith('item.')) {
      const error = addSpecial(rows, stat, first);
      if (error !== null) {
        return { ok: false, error };
      }
    } else if (rest.length === 0) {
      rows.and.push(entryOf(first, stat));
    } else {
      rows.counts.push({
        type: 'count',
        value: { min: 1 },
        disabled: stat.disabled,
        filters: stat.tradeIds.map((id) => entryOf(id, stat)),
      });
    }
  }
  return {
    ok: true,
    value: { and: rows.and, groups: [...rows.groups, ...rows.counts], filterWrites: rows.writes },
  };
};
