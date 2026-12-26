// depthOf (S4 R9): how many tiers of a stat's mod the base can roll, over the injected PoE2 tier table
// (`src/Ladder/DropOrder.cs:171-196`, `src/Ladder/Suggest/Poe2LadderPolicy.cs:107-113`).
import type { Poe2TierTable, StatFilter } from '../types.ts';

/** `explicit.stat_123` -> `123`: the table is keyed by the bare trade stat hash. */
const STAT_PREFIX = /^[a-z]+\.stat_/u;

/**
 * The weight under the first of the entry's keys the base carries (every base carries `default`), 0
 * when none. The table arrives from a file: a short or unreadable row reads as 0, never a throw.
 */
const spawnWeight = (entry: unknown, baseTags: readonly unknown[]): number => {
  if (typeof entry !== 'object' || entry === null || !('keys' in entry) || !('weights' in entry)) {
    return 0;
  }
  const { keys, weights } = entry;
  if (!Array.isArray(keys) || !Array.isArray(weights)) {
    return 0;
  }
  const at = keys.findIndex((key) => key === 'default' || baseTags.includes(key));
  const weight: unknown = at === -1 ? 0 : weights[at];
  return typeof weight === 'number' && Number.isFinite(weight) ? weight : 0;
};

/**
 * The count of the stat's mod entries that roll on the base (a positive weight under the first key the
 * base carries), null when none. `baseType` keys the table's `baseTags`, an unknown base carries only
 * `default`.
 */
export const depthOf = (
  stat: StatFilter,
  baseType: string | null,
  table: Poe2TierTable,
): number | null => {
  const tags: unknown = baseType === null ? undefined : table.baseTags.get(baseType);
  const baseTags: readonly unknown[] = Array.isArray(tags) ? tags : [];
  const entries: unknown = table.entries.get((stat.tradeIds[0] ?? '').replace(STAT_PREFIX, ''));
  if (!Array.isArray(entries)) {
    return null;
  }
  const depth = entries.filter((entry) => spawnWeight(entry, baseTags) > 0).length;
  return depth > 0 ? depth : null;
};
