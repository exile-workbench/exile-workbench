// @layer unit. Which changes, made for the build as it is given, cannot be made in another state of it.
import { describe, expect, it } from 'vitest';
import { corpusState, gem, group } from '../answers/answers.testkit.ts';
import type { BuildFacts, Change } from '../engine/protocol.ts';
import { misplacedIn } from './place.ts';

const bannerGroup = (): BuildFacts['skillGroups'][number] => ({
  ...group([gem('War Banner'), gem('Expanse')]),
  slot: 'Body Armour',
});
const arrowGroup = (): BuildFacts['skillGroups'][number] =>
  group([gem('Lightning Arrow'), gem('Lightning Rod')]);
const factsHere = (): BuildFacts => corpusState('p2-flameblast').facts;
const withGroups = (...groups: BuildFacts['skillGroups']): BuildFacts => ({
  ...factsHere(),
  skillGroups: groups.map((each, at) => ({ ...each, position: at + 1 })),
});
const withPassives = (...ids: readonly number[]): BuildFacts => ({
  ...factsHere(),
  passives: {
    ...factsHere().passives,
    allocated: ids.map((id) => ({
      ...{ id, name: `passive ${String(id)}`, type: 'Notable', ascendancy: null },
      ...{ weaponSet: 0, lines: [], isQuestReward: false, choice: null },
    })),
  },
});

const change = {
  arrow: [{ kind: 'main-skill', group: 2, skill: 1 }],
  passive: [{ kind: 'passive', act: 'add', weaponSet: 0, path: [{ id: 3 }] }],
  all: [{ kind: 'weapon-sets', group: 'all', sets: [1] }],
} as const satisfies Readonly<Record<string, readonly Change[]>>;

describe('a change in another state', () => {
  const [banner, arrow] = [bannerGroup(), arrowGroup()];
  const given = withGroups(banner, arrow);

  it('is refused where another skill group stands at its position', () => {
    // The body armour went, and its banner with it.
    const misplaced = misplacedIn(given, withGroups(arrow));

    expect(misplaced(change.arrow)).toMatch(/^the skill group it changes is not at its place/u);
    expect(misplaced(change.all)).toBeNull();
  });

  it('is made in a group that is switched off, or whose supports are others', () => {
    const other = { ...group([gem('Lightning Arrow'), gem('Bloodlust')]), enabled: false };

    expect(misplacedIn(given, withGroups(banner, other))(change.arrow)).toBeNull();
  });

  it('is refused when its passive is reached from a tree that is not there', () => {
    expect(misplacedIn(withPassives(1, 2), withPassives(1))(change.passive)).toMatch(
      /this state has another tree$/u,
    );
    expect(misplacedIn(withPassives(1), withPassives(1, 2))(change.passive)).toBeNull();
  });
});
