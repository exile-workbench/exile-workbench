// The drop key, drop order, relax order and droppable set (S4 R9, R10). Old repo: `src/Ladder/DropOrder.cs:99-107,
// 436-451`, `src/Ladder/Suggest/StatRanking.cs:76-92, 101-108, 126-128, 153-164`. The amulet carry list and the
// identity rule are the run's policy's (S23 R17); PoE2's carry list is empty (`Poe2LadderPolicy.cs:91`).
import { CLASS_PRIOR } from '../constants.ts';
import { poe2Policy } from '../policy/poe2.ts';
import type { LadderPolicy } from '../policy/types.ts';
import type { KeyedStat, StatFilter } from '../types.ts';
import { tierWeight } from './tier-weight.ts';

/** S13 R22: the run's one key per stat (RunState.keyOf), the prior when nothing is learned. */
type KeyOf = (stat: StatFilter) => KeyedStat;

const CHAOS_RESISTANCE = /chaos resistance/iu;
const ELEMENTAL_RESISTANCE =
  /to (?:fire|cold|lightning)(?: and (?:fire|cold|lightning))? resistance/iu;
const ALL_RESISTANCES = /all elemental resistances|to all resistances/iu;
const ATTRIBUTES = /to (?:strength|dexterity|intelligence)|all attributes/iu;
const UTILITY = /regenerat|stun|light radius|reflect|thorns/iu;

/** Lower class = dropped earlier; the index into `CLASS_PRIOR`. */
const dropClass = (statRef: string): 0 | 1 | 2 | 3 | 4 | 5 => {
  if (CHAOS_RESISTANCE.test(statRef)) {
    return 0;
  }
  if (ELEMENTAL_RESISTANCE.test(statRef)) {
    return 1;
  }
  if (ALL_RESISTANCES.test(statRef)) {
    return 2;
  }
  if (ATTRIBUTES.test(statRef)) {
    return 3;
  }
  return UTILITY.test(statRef) ? 4 : 5;
};

/** The reference's `/^(?:explicit|fractured)\.stat_(\d+)$/` (`DropOrder.cs` CarryStatId). */
const CARRY_STAT_ID = /^(?:explicit|fractured)\.stat_(\d+)$/u;

/** `DropOrder.IsAmuletCarry`: on an amulet, a stat of the policy's carry list takes the top class. */
const isAmuletCarry = (
  stat: StatFilter,
  category: string | null,
  carry: ReadonlySet<string>,
): boolean => {
  if (category !== 'Amulet') {
    return false;
  }
  const hash = CARRY_STAT_ID.exec(stat.tradeIds[0] ?? '')?.[1];
  return hash !== undefined && carry.has(hash);
};

/** The run's policy and the item's category, read for the amulet carry list (S23 R19). */
type CarryOf = { readonly policy: LadderPolicy; readonly category: string | null };

/** `CLASS_PRIOR[class] * tierWeight(stat, depth)`: smaller is dropped earlier. */
export const dropKey = (
  stat: StatFilter,
  depth: number | null,
  { policy, category }: CarryOf = { policy: poe2Policy, category: null },
): number =>
  CLASS_PRIOR[
    isAmuletCarry(stat, category, policy.amuletCarryHashes) ? 5 : dropClass(stat.statRef)
  ] * tierWeight(stat, depth);

/** A non-comparable roll reads as a middling value. */
const goodnessOf = (stat: StatFilter): number => stat.roll?.goodness ?? 0.5;

/** The reference's `(a - b)`: a NaN difference reads as 0. */
const compare = (a: number, b: number): number => {
  const difference = a - b;
  return Number.isNaN(difference) ? 0 : difference;
};

const sortedBy = (
  stats: readonly StatFilter[],
  keyOf: KeyOf,
  direction: 'ascending' | 'descending',
): StatFilter[] => {
  const sign = direction === 'ascending' ? 1 : -1;
  const ranked = stats.map((stat) => ({
    stat,
    key: keyOf(stat).key,
    goodness: goodnessOf(stat),
  }));
  // Array.prototype.toSorted is stable: equal key and goodness keep their input order.
  return ranked
    .toSorted((a, b) => {
      const byKey = compare(a.key, b.key);
      return byKey === 0 ? sign * compare(a.goodness, b.goodness) : byKey;
    })
    .map((row) => row.stat);
};

/** Key ascending, ties by the worse roll first (goodness ascending), stable. */
export const dropOrder = (stats: readonly StatFilter[], keyOf: KeyOf): StatFilter[] =>
  sortedBy(stats, keyOf, 'ascending');

/** The same key, ties by the best roll first (goodness descending), stable. */
export const relaxOrder = (stats: readonly StatFilter[], keyOf: KeyOf): StatFilter[] =>
  sortedBy(stats, keyOf, 'descending');

/**
 * The active stats in drop order minus identity stats. The 2-active floor of R10 is the drop rung's
 * count (`SuggestLadder.Walk.cs:385-387`), not a cut of this set: an empty set picks the identity budget
 * and dial path (R11, R12).
 */
export const droppableSet = (
  active: readonly StatFilter[],
  keyOf: KeyOf,
  policy: LadderPolicy = poe2Policy,
): StatFilter[] => dropOrder(active, keyOf).filter((stat) => !policy.isIdentity(stat));
