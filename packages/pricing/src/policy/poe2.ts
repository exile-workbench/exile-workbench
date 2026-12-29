// The PoE2 LadderPolicy: the facts moved behind the seam, behaviour unchanged. Pattern: Strategy (the PoE2
// one, `old: service-dotnet/src/Ladder/Suggest/Poe2LadderPolicy.cs`).
import { buildQuery } from '../query/build-query.ts';
import { isSent } from '../query/stat-rows.ts';
import { depthOf } from '../rank/depth.ts';
import { isIdentity } from '../rank/is-identity.ts';
import type { PricingInput, StatFilter } from '../types.ts';
import type { LadderPolicy } from './types.ts';

/** 29.12.2026: of a rare jewel's lines a pair makes the price, and the drop key ranks every jewel line alike. */
const isRareJewel = (
  { rarity, category }: PricingInput['item'],
  activeStats: readonly StatFilter[],
): boolean => {
  const lines = activeStats.filter(isSent).length;
  return (
    rarity === 'Rare' &&
    category === 'Jewel' &&
    (lines === 3 || lines === 4) &&
    !activeStats.some(isIdentity)
  );
};

export const poe2Policy: LadderPolicy = {
  game: 'poe2',
  unitCurrency: 'exalted',
  requiredRates: ['divine', 'exalted'],
  // 27.12.2026: on 13 real sales the second cheapest ask had a median ratio of 1.00 to the sale, the band's low 1.28.
  headline: 'second-cheapest',
  // 27.12.2026: identical asks of 97 chaos stood at 0.7 to 12 two days later, so no number of them is a price.
  anchorSetsPrice: false,
  // The old PoE2 panel showed no trash chip.
  trashMaxChaos: null,
  sweepCurrencies: ['exalted', 'chaos', 'divine'],
  usesPseudo: true,
  usesCountOracle: true,
  readsCountOracle: true,
  usesWeights: true,
  // `Poe2LadderPolicy.cs:91`: no PoE2 amulet list was graded.
  amuletCarryHashes: new Set<string>(),
  tierDepthOf: (_category, baseType, { tierTable }) =>
    tierTable === null ? null : (stat: StatFilter) => depthOf(stat, baseType, tierTable),
  buildQuery: (input, activeStats) => buildQuery(input, activeStats),
  pricesBySubset: isRareJewel,
  isIdentity,
} as const;
