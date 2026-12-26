// @layer e2e. S43 R37: a staff against two one-handed weapons and against a bow with a quiver on the real PoB: a weapon alone where it fits, else both hands together. The piece against a build that was changed by hand to the same weapons, and its own list through `try` and `change`.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { expect, it } from 'vitest';
import { bothWays, bowAndQuiver, noOffHand, rare } from './compare-hands.testkit.ts';
import { sharedPobs } from './pob.testkit.ts';

const PAIR_MS = loadScaledMs(120_000);
const shared = sharedPobs();
const both = { 'Both hands': null } as const;

const alone = { ...both, 'Weapon 1': null } as const;

it(
  'the staff empties the off hand, and of two one-handed weapons the first goes in alone',
  async () => {
    const byHand = [noOffHand, [rare('Weapon 1', 'Iron Staff', '+80 to maximum Life')]];

    expect(
      await shared.withPob(async (pob) => bothWays(pob, { corpus: 'p1-cospri-coc', byHand })),
    ).toEqual({
      ...{ there: { told: both, wrong: [] }, back: { told: alone, wrong: [] } },
    });
  },
  PAIR_MS,
);

it(
  'the bow goes in alone for the staff, its quiver only with it, and the staff takes both away',
  async () => {
    const byHand = [bowAndQuiver('Warmonger Bow', 'Broadhead Quiver')];

    expect(
      await shared.withPob(async (pob) => bothWays(pob, { corpus: 'p2-flameblast', byHand })),
    ).toEqual({
      ...{ there: { told: alone, wrong: [] }, back: { told: both, wrong: [] } },
    });
  },
  PAIR_MS,
);
