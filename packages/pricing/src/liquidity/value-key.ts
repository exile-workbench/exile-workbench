// S13 R24: the value key `nt:<name>#T<tier>` of a stat (`Ladder/DropOrder.cs:211-234`).
import type { StatFilter } from '../types.ts';

/** The source with the lowest tier above 0 and a non-empty name, the first on a tie, else null. */
export const valueKeyOf = (
  stat: Pick<StatFilter, 'sourceTiers' | 'sourceNames'>,
): string | null => {
  const names = stat.sourceNames;
  if (names === undefined) {
    return null;
  }
  let bestName: string | null = null;
  let bestTier = 0;
  for (const [index, tier] of stat.sourceTiers.entries()) {
    const name = names[index] ?? null;
    // Strict `<`: a tie on tier keeps the first source in array order.
    if (
      tier !== null &&
      tier > 0 &&
      name !== null &&
      name !== '' &&
      (bestName === null || tier < bestTier)
    ) {
      bestName = name;
      bestTier = tier;
    }
  }
  return bestName === null ? null : `nt:${bestName}#T${String(bestTier)}`;
};
