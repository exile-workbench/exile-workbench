// The PoE2 LadderPolicy (S23 R18): S4's facts moved behind the seam, behaviour unchanged. Pattern: Strategy (the PoE2
// one, `old: service-dotnet/src/Ladder/Suggest/Poe2LadderPolicy.cs`).
import { buildQuery } from '../query/build-query.ts';
import { depthOf } from '../rank/depth.ts';
import { isIdentity } from '../rank/is-identity.ts';
import type { StatFilter } from '../types.ts';
import type { LadderPolicy } from './types.ts';

export const poe2Policy: LadderPolicy = {
  game: 'poe2',
  unitCurrency: 'exalted',
  requiredRates: ['divine', 'exalted'],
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
  isIdentity,
} as const;
