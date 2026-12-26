// A stored poe.ninja pass that asked every type and holds the Headhunter on its Heavy Belt and a Prism of Belief, whose lines vary: headhunterPass.
import { NINJA_TYPES, type LeagueId } from '@exile-workbench/contracts';
import type { NinjaStore } from '@exile-workbench/store';

/** The pass as downloaded at `ms`: 20 chaos and 400 exalted a divine, the belt at 9 divines, the jewel at 0.01, 12 listings each. */
export const headhunterPass = (
  league: LeagueId,
  ms: number,
): Parameters<NinjaStore['insertPass']>[0] => {
  const sha = 'e'.repeat(64);
  return {
    ...{ league, ts: ms, first_download_ms: ms, currency_sha256: sha },
    ...{ divine_chaos: 20, exalted_per_divine: 400, types: JSON.stringify(NINJA_TYPES) },
    ...{ missing: '[]', parts: '{}', payload: '', prices_v: 2 },
    prices: JSON.stringify({
      ...{ v: 2, divineChaos: 20, exaltedPerDivine: 400, exaltedChaos: 0.05, lines: {} },
      ...{ byTradeId: { chaos: 1, divine: 20, exalted: 0.05 }, readTypes: ['Currency'] },
      currencySha256: sha,
      uniques: {
        Headhunter: [
          {
            ...{ type: 'UniqueAccessories', variant: 'Heavy Belt', divines: 9, chaos: 180 },
            ...{ listingCount: 12, thin: false },
          },
        ],
        'Prism of Belief': [
          {
            ...{ type: 'UniqueJewels', variant: 'Diamond', divines: 0.01, chaos: 0.2 },
            ...{ listingCount: 12, thin: false },
          },
        ],
      },
    }),
  };
};
