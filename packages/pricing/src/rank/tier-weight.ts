// tierWeight (S4 R9): how much a stat's best tier argues against dropping it (`src/Ladder/DropOrder.cs:114-143`).
import { TIER_WEIGHT } from '../constants.ts';
import type { StatFilter } from '../types.ts';

const baseOf = (best: number): number => {
  switch (best) {
    case 1: {
      return TIER_WEIGHT.t1;
    }
    case 2: {
      return TIER_WEIGHT.t2;
    }
    case 3: {
      return TIER_WEIGHT.t3;
    }
    default: {
      return TIER_WEIGHT.otherTier;
    }
  }
};

/**
 * The best (lowest) positive tier among the sources picks the base. Untiered: 2.5 for an `implicit.`
 * id, else 1. A best tier of 1 to 3 with a known depth is scaled by `clamp(depth / 8, 0.4, 1)`.
 */
export const tierWeight = (stat: StatFilter, depth: number | null): number => {
  const tiers = stat.sourceTiers.filter((tier): tier is number => tier !== null && tier > 0);
  if (tiers.length === 0) {
    return (stat.tradeIds[0] ?? '').startsWith('implicit.')
      ? TIER_WEIGHT.untieredImplicit
      : TIER_WEIGHT.untiered;
  }
  const best = Math.min(...tiers);
  const base = baseOf(best);
  // Only the tiers that earn a bonus are corrected: a top tier impresses only after a long ladder.
  if (best > 3 || depth === null) {
    return base;
  }
  const factor = Math.min(
    TIER_WEIGHT.depthFactorMax,
    Math.max(TIER_WEIGHT.depthFactorMin, depth / TIER_WEIGHT.depthDivisor),
  );
  return 1 + (base - 1) * factor;
};
