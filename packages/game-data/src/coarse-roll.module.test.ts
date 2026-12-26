// @layer module. S6 R18, AC63, S23 R11, AC32 (25.12.2026): in both games a small whole roll is searched at the roll itself, over the real EE2 and APT bundles.
import { LeagueIdSchema, type Result } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { bundledBuildDeps } from './build-deps.testkit.ts';
import { buildInput, type BuildRequest, type Rung0Outcome } from './build-input.ts';
import { loadPoe1GameData } from './poe1/apt-core.testkit.ts';
import type { ItemRefusal } from './rung0/refusals.ts';

type Build = (req: BuildRequest) => Result<Rung0Outcome, ItemRefusal>;

/** Prism of Belief, whose one line decides its price: asks of 25.12.2026 were 0.53 divine at +1, 30 at +2, 229 at +3. */
const prism = (roll: string): string => `Item Class: Jewels
Rarity: Unique
Prism of Belief
Diamond
--------
Limited to: 1
--------
Item Level: 82
--------
{ Unique Modifier }
+${roll} to Level of all Comet Skills
--------
Corrupted
`;

const PEREPITEIA = `Item Class: Shields
Rarity: Unique
Perepiteia
Ezomyte Spiked Shield
--------
Chance to Block: 25%
Evasion Rating: 780 (augmented)
Energy Shield: 160 (augmented)
--------
Requirements:
Level: 62
Dex: 85
Int: 85
--------
Sockets: W-W
--------
Item Level: 85
--------
{ Unique Modifier }
+2(1-3) to Level of Socketed Lightning Gems
{ Unique Modifier }
Triggers Level 20 Lightning Aegis when Equipped
{ Unique Modifier }
5(1-20)% increased Attack Speed
{ Unique Modifier }
300(300-400)% increased Evasion and Energy Shield
{ Unique Modifier }
+66(1-75) to maximum Mana
`;

/** What each searched line asks for, by its stat ref. */
const minsOf = (
  build: Build | undefined,
  itemText: string,
  end: 'min' | 'looseMin' = 'min',
): Record<string, unknown> => {
  const built = build?.({
    itemText,
    unidUnique: null,
    league: LeagueIdSchema.parse('Standard'),
    trade: { collapse: 'api', currency: null, listed: null },
  });
  if (built?.ok !== true || built.value.kind !== 'input') {
    throw new Error('the copy is no input');
  }
  return Object.fromEntries(built.value.input.stats.map((s) => [s.statRef, s.roll?.[end]]));
};

describe('a small whole roll in the first search', () => {
  let poe1: Build | undefined;
  let poe2: Build | undefined;
  beforeAll(async () => {
    const [deps, gameData] = await Promise.all([bundledBuildDeps(), loadPoe1GameData()]);
    poe2 = (req) => buildInput(deps, req);
    poe1 = gameData.buildInput;
  }, 120_000);

  it('PoE2: +2(1-3) to Level of all Comet Skills asks for +2, as +1, +3 and a perfect +2(1-2) ask for theirs', () => {
    const ref = '# to Level of all # Skills';
    expect(
      ['1(1-3)', '2(1-3)', '3(1-3)', '2(1-2)'].map((roll) => minsOf(poe2, prism(roll))[ref]),
    ).toEqual([1, 2, 3, 2]);
    // The min EE2 asked for stays beside a held roll: an empty first search falls back on it (S4 R13).
    expect(
      ['1(1-3)', '2(1-3)', '3(1-3)'].map((roll) => minsOf(poe2, prism(roll), 'looseMin')[ref]),
    ).toEqual([undefined, 1, undefined]);
  });

  it('PoE1: +2(1-3) to Level of Socketed Lightning Gems asks for +2, and a line loosened by more than a step stays loosened', () => {
    expect(minsOf(poe1, PEREPITEIA)).toMatchObject({
      '+# to Level of Socketed Lightning Gems': 2,
      '#% increased Attack Speed': 3,
      '+# to maximum Mana': 58,
    });
    expect(minsOf(poe1, PEREPITEIA, 'looseMin')).toMatchObject({
      '+# to Level of Socketed Lightning Gems': 1,
      '#% increased Attack Speed': undefined,
    });
  });
});
