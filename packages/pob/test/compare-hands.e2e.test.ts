// @layer e2e. S43 R37: two one-handed weapons against a bow with a quiver on the real PoB: a weapon alone where it fits, else both hands together. The piece against a build that was changed by hand to the same weapons, and its own list through `try` and `change`.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { expect, it } from 'vitest';
import { bothWays, bowAndQuiver, noOffHand } from './compare-hands.testkit.ts';
import { sharedPobs } from './pob.testkit.ts';

const PAIR_MS = loadScaledMs(120_000);
const shared = sharedPobs();
const both = { 'Both hands': null } as const;

it(
  'both hands go over together both ways, and their list gives the same numbers in one call',
  async () => {
    const byHand = [noOffHand, bowAndQuiver('Thicket Bow', 'Sharktooth Arrow Quiver')];

    expect(
      await shared.withPob(async (pob) => bothWays(pob, { corpus: 'p1-cospri-coc', byHand })),
    ).toEqual({
      ...{ there: { told: both, wrong: [] }, back: { told: both, wrong: [] } },
    });
  },
  PAIR_MS,
);
