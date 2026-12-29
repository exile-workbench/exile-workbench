// The PoE1 LadderPolicy. Pattern: Strategy (the PoE1 one, `old: Ladder/Suggest/Poe1LadderPolicy.cs:13-55`):
// chaos with the divine rate beside it, pseudo, tier weights over PoB1's tables, the graded amulet carry list, the
// old identity rule (`old: Ladder/Suggest/StatRanking.cs:21-58`), and APT's own body builder handed in as a port.
import { TRASH_MAX_CHAOS } from '../constants.ts';
import type { Poe1TierTable, RunContext, StatFilter } from '../types.ts';
import type { LadderPolicy } from './types.ts';

/** `IDENTITY_TAGS`: what makes the item that item, never a roll it happens to carry. */
const IDENTITY_TAGS: readonly string[] = [
  'fractured',
  'synthesised',
  'corrupted',
  'implicit',
  'shaper',
  'elder',
  'crusader',
  'hunter',
  'redeemer',
  'warlord',
] as const;

/** `GEM_LEVEL_REF`: `+N to Level of all|Socketed <X> Gems`, the template or the rolled line. */
const GEM_LEVEL_REF = /^\+(?:#|\d+) to Level of (?:all|Socketed) .*Gems/u;

/** `GEM_LEVEL_DOMAIN`: an explicit or an enchant; a crafted copy is re-added at the bench. */
const GEM_LEVEL_DOMAIN = /^(?:explicit|enchant)\./u;

const tradeIdOf = (stat: StatFilter): string => stat.tradeIds[0] ?? '';

const isPoe1Identity = (stat: StatFilter): boolean =>
  IDENTITY_TAGS.includes(stat.tag) ||
  tradeIdOf(stat).startsWith('implicit.') ||
  (GEM_LEVEL_DOMAIN.test(tradeIdOf(stat)) && GEM_LEVEL_REF.test(stat.statRef));

/** `DropOrder.cs:77-86` AMULET-CARRY-IDS: NeverSink's graded `[0801] Top Value` amulet hashes. */
const AMULET_CARRY_HASHES: readonly string[] = [
  '1078455967',
  '1147690586',
  '3988349707',
  '4283407333',
  '599749213',
  '619213329',
  '67169579',
] as const;

/** `DropOrder.cs` CategoryTag: the class tag a category's bases carry, the jewel unions included. */
const CATEGORY_TAG: Readonly<Record<string, string>> = {
  Boots: 'boots',
  Gloves: 'gloves',
  Helmet: 'helmet',
  'Body Armour': 'body_armour',
  Shield: 'shield',
  Ring: 'ring',
  Amulet: 'amulet',
  Belt: 'belt',
  Quiver: 'quiver',
  Claw: 'claw',
  Bow: 'bow',
  Sceptre: 'sceptre',
  Wand: 'wand',
  Staff: 'staff',
  Warstaff: 'warstaff',
  Dagger: 'dagger',
  'Rune Dagger': 'rune_dagger',
  'One-Handed Axe': 'axe',
  'Two-Handed Axe': 'axe',
  'One-Handed Mace': 'mace',
  'Two-Handed Mace': 'mace',
  'One-Handed Sword': 'sword',
  'Two-Handed Sword': 'sword',
  Jewel: 'jewel',
  'Abyss Jewel': 'abyss_jewel',
  'Cluster Jewel': 'cluster_jewel',
} as const;

const ONE_HAND = ['one_hand_weapon', 'onehand', 'weapon'] as const;
const TWO_HAND = ['two_hand_weapon', 'twohand', 'weapon'] as const;

/** `DropOrder.cs` WeaponTags: the tags every PoB base of a weapon category carries after its class tag. */
const WEAPON_TAGS: Readonly<Record<string, readonly string[]>> = {
  'One-Handed Sword': ONE_HAND,
  'Two-Handed Sword': TWO_HAND,
  'One-Handed Axe': ONE_HAND,
  'Two-Handed Axe': TWO_HAND,
  'One-Handed Mace': ONE_HAND,
  'Two-Handed Mace': TWO_HAND,
  Sceptre: ONE_HAND,
  Claw: ONE_HAND,
  Dagger: ['attack_dagger', ...ONE_HAND],
  'Rune Dagger': ['dagger', ...ONE_HAND],
  Bow: ['ranged', ...TWO_HAND],
  Wand: ['ranged', ...ONE_HAND],
  Staff: TWO_HAND,
  Warstaff: ['staff', 'attack_staff', ...TWO_HAND],
} as const;

/** `DropOrder.cs` BaseTag: per-base tags ahead of the class union, as PoB's `Bases/jewel.lua` tags them. */
const BASE_TAG: Readonly<Record<string, string>> = {
  'Crimson Jewel': 'crimson_jewel',
  'Viridian Jewel': 'viridian_jewel',
  'Cobalt Jewel': 'cobalt_jewel',
  'Prismatic Jewel': 'prismatic_jewel',
  'Assembled Eye Jewel': 'abyss_jewel_special',
  'Small Cluster Jewel': 'expansion_jewel_small',
  'Medium Cluster Jewel': 'expansion_jewel_medium',
  'Large Cluster Jewel': 'expansion_jewel_large',
  'Murderous Eye Jewel': 'abyss_jewel_melee',
  'Searching Eye Jewel': 'abyss_jewel_ranged',
  'Hypnotic Eye Jewel': 'abyss_jewel_caster',
  'Ghastly Eye Jewel': 'abyss_jewel_summoner',
} as const;

/** `DropOrder.cs` Archetype: the armour values a base carries, keyed A, E, S in that order. */
const ARCHETYPE: Readonly<Record<string, string>> = {
  A: 'str_armour',
  E: 'dex_armour',
  S: 'int_armour',
  AE: 'str_dex_armour',
  AS: 'str_int_armour',
  ES: 'dex_int_armour',
  AES: 'str_dex_int_armour',
} as const;

/** `DropOrder.BaseTagsOf`: the base's tags as its category and armour archetype tell them, `default` last. */
const baseTagsOf = (
  category: string | null,
  baseType: string | null,
  table: Poe1TierTable,
): string[] => {
  const base = baseType === null ? undefined : table.bases.get(baseType);
  const key =
    (base?.armour === true ? 'A' : '') +
    (base?.evasion === true ? 'E' : '') +
    (base?.energyShield === true ? 'S' : '');
  const archetype = ARCHETYPE[key];
  return [
    ...(baseType === null || BASE_TAG[baseType] === undefined ? [] : [BASE_TAG[baseType]]),
    ...(category === null || CATEGORY_TAG[category] === undefined ? [] : [CATEGORY_TAG[category]]),
    ...(category === null ? [] : (WEAPON_TAGS[category] ?? [])),
    ...(archetype === undefined ? [] : [archetype, 'armour']),
    'default',
  ];
};

/** `explicit.stat_123` -> `123`: the table is keyed by the bare trade stat hash. */
const STAT_PREFIX = /^[a-z]+\.stat_/u;

/** `DropOrder.SpawnWeight`: the first of the entry's own keys the base carries decides; none = 0. */
const spawnWeight = (
  entry: { readonly keys: readonly string[]; readonly weights: readonly number[] },
  tags: readonly string[],
): number => {
  const at = entry.keys.findIndex((key) => key === 'default' || tags.includes(key));
  return at === -1 ? 0 : (entry.weights[at] ?? 0);
};

const tierDepthOf = (
  category: string | null,
  baseType: string | null,
  { poe1TierTable }: Pick<RunContext, 'tierTable' | 'poe1TierTable'>,
): ((stat: StatFilter) => number | null) | null => {
  if (poe1TierTable === undefined || poe1TierTable === null) {
    return null;
  }
  const tags = baseTagsOf(category, baseType, poe1TierTable);
  return (stat) => {
    const entries = poe1TierTable.entries.get(tradeIdOf(stat).replace(STAT_PREFIX, ''));
    const depth = (entries ?? []).filter((entry) => spawnWeight(entry, tags) > 0).length;
    return depth > 0 ? depth : null;
  };
};

export const poe1Policy: LadderPolicy = {
  game: 'poe1',
  unitCurrency: 'chaos',
  requiredRates: ['divine'],
  headline: 'band-low',
  anchorSetsPrice: true,
  trashMaxChaos: TRASH_MAX_CHAOS,
  // PoE1 prices as before, its site order was never measured wrong.
  sweepCurrencies: [],
  usesPseudo: true,
  // Declared as the old policy does (`Poe1LadderPolicy.cs:33`).
  usesCountOracle: true,
  readsCountOracle: true,
  usesWeights: true,
  amuletCarryHashes: new Set(AMULET_CARRY_HASHES),
  tierDepthOf,
  buildQuery: (input, activeStats, { poe1Request }) =>
    poe1Request === undefined
      ? { ok: false, error: { kind: 'not-ported', error: 'PoE1 request builder missing' } }
      : poe1Request(input, activeStats),
  pricesBySubset: () => false,
  isIdentity: isPoe1Identity,
} as const;
