// @layer unit. Which changes, made for the build as it is given, cannot be made in another state of it.
import { describe, expect, it } from 'vitest';
import { corpusState, gem, group } from '../answers/answers.testkit.ts';
import type { BuildFacts, Change } from '../engine/protocol.ts';
import { placedIn } from './place.ts';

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

const whyIn = (given: BuildFacts, there: BuildFacts) => (changes: readonly Change[]) => {
  const placed = placedIn({ given, there }, [])(changes);
  return 'why' in placed ? placed.why : null;
};

describe('a change in another state', () => {
  const [banner, arrow] = [bannerGroup(), arrowGroup()];
  const given = withGroups(banner, arrow);

  it('is refused where another skill group stands at its position', () => {
    // The body armour went, and its banner with it.
    const misplaced = whyIn(given, withGroups(arrow));

    expect(misplaced(change.arrow)).toMatch(/^the skill group it changes is not at its place/u);
    expect(misplaced(change.all)).toBeNull();
  });

  it('is made in a group that is switched off, or whose supports are others', () => {
    const other = { ...group([gem('Lightning Arrow'), gem('Bloodlust')]), enabled: false };

    expect(whyIn(given, withGroups(banner, other))(change.arrow)).toBeNull();
  });

  it('is refused when its passive is reached from a tree that is not there', () => {
    expect(whyIn(withPassives(1, 2), withPassives(1))(change.passive)).toMatch(
      /this state has another tree$/u,
    );
    expect(whyIn(withPassives(1), withPassives(1, 2))(change.passive)).toBeNull();
  });

  it('is refused where another skill of its group has the number it goes by', () => {
    const skills = ['Enduring Legacy', 'Defiance Banner', 'War Banner'];
    const legacy = (...names: readonly string[]): BuildFacts =>
      withGroups({ ...group([gem('Enduring Legacy')]), skills: names });
    // Defiance Banner is switched off there, so the skills behind it move up.
    const there = legacy('Enduring Legacy', 'War Banner');
    const main = (skill: number): readonly Change[] => [{ kind: 'main-skill', group: 1, skill }];
    const choice = (over: object): readonly Change[] => [
      { kind: 'skill-choices', group: 1, skill: 2, ...over },
    ];

    expect(whyIn(legacy(...skills), there)(main(2))).toBe(
      'it goes by Defiance Banner, and in this state War Banner stands at the place of that skill',
    );
    expect(whyIn(legacy(...skills), there)(main(1))).toBeNull();
    expect(whyIn(legacy(...skills), there)(choice({ stages: 3 }))).toMatch(/^it goes by Defiance/u);
    expect(whyIn(legacy(...skills), there)(choice({ on: 'off' }))).toBeNull();
  });
});

describe('a gem behind one the state takes out', () => {
  const [first, second, third] = ['a', 'b', 'c'].map((id) => gem(id));
  const removed = (place: number): Change => ({
    ...{ kind: 'gem', act: 'remove', group: 1, place, gem: 'x' },
  });
  const replaced = (place: number): Change => ({
    ...{ kind: 'gem', act: 'replace', group: 1, place, gem: 'x', with: 'y' },
    ...{ level: 1, quality: 0, on: 'on' },
  });
  const inState = (...changes: readonly Change[]) => {
    const gems = [first, second, third].filter((each) => each !== undefined);
    const facts = withGroups(group([gem('Arc'), ...gems]));
    return placedIn({ given: facts, there: facts }, [removed(2)])(changes);
  };

  it('is changed at the place it has there, also after a change of the same group', () => {
    expect(inState(replaced(4))).toEqual({ changes: [replaced(3)] });
    expect(inState(removed(3), replaced(3))).toEqual({ changes: [removed(2), replaced(2)] });
  });

  it('is refused when it is the one that went', () => {
    expect(inState(replaced(2))).toEqual({
      why: 'the gem it changes is not in its skill group in this state',
    });
  });
});
