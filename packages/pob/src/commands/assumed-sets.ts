// Which weapon sets of a character's skills nobody gave: GGG names no set of a skill, so PoB's import takes each one whose weapons allow it, and only a change made since says which one the player chose.
import type { Result } from '@exile-workbench/contracts';
import type { Refusal } from '../answers/answer.ts';
import type { PobBuild } from '../builds/build.ts';
import type { XmlElement } from '../builds/build-id.ts';
import type { BuildStore } from '../builds/build-store.ts';
import type { Change, SkillGroup } from '../engine/protocol.ts';
import { groupsOf } from '../lines/gem-texts.ts';
import { attribute, childrenNamed } from '../same/elements.ts';
import { stored } from './held-build.ts';

type Text = Pick<PobBuild, 'xml'>;
/** A change on the way from the import to the build. `before` is null when that build is held no more. */
type Step = {
  readonly before: Text | null;
  readonly after: Text;
  readonly changes: readonly Change[];
};

/** `isAssumed` is asked about a group of the build. `isWhole` = every change since the import is known. */
export type AssumedSets = {
  readonly isAssumed: (group: SkillGroup) => boolean;
  readonly isWhole: boolean;
};

const firstGem = (group: XmlElement): XmlElement | undefined => childrenNamed(group, 'Gem')[0];

/** What a group is known by in the text of each build: its place moves as others come and go. */
const keysOf = ({ xml }: Text): readonly string[] => {
  const seen = new Map<string, number>();
  return groupsOf(xml).map((group) => {
    const gem = firstGem(group);
    const skill = gem === undefined ? '' : attribute(gem, 'skillId');
    const key = `${attribute(group, 'slot')} ${skill}`;
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return `${key} ${String(nth)}`;
  });
};

const standsOn = (group: XmlElement | undefined, sets: readonly number[]): boolean =>
  group !== undefined &&
  [1, 2].every((set) => (attribute(group, `set${String(set)}`) === 'true') === sets.includes(set));

const startsWith = (group: XmlElement | undefined, gem: string | undefined): boolean => {
  const first = group === undefined ? undefined : firstGem(group);
  return first !== undefined && attribute(first, 'gemId') === gem;
};

const chosenIn = ({ before, after, changes }: Step): readonly string[] => {
  const [was, is] = [keysOf(before ?? after), keysOf(after)];
  const on = groupsOf(after.xml);
  return changes.flatMap((change): readonly string[] => {
    if (change.kind === 'weapon-sets') {
      const { group, sets } = change;
      // A change of all skills leaves those where they were that cannot run there.
      return group === 'all'
        ? is.filter((_, at) => standsOn(on[at], sets))
        : was.slice(group - 1, group);
    }
    if (change.kind === 'skill-group' && change.weaponSets !== undefined) {
      const [first] = change.gems;
      return is.filter((key, at) => !was.includes(key) && startsWith(on[at], first?.gem));
    }
    return [];
  });
};

// PoB gives the skill of a weapon the set that weapon stands in: nothing is assumed there.
const isOfWeapon = ({ grantedBy, slot }: SkillGroup): boolean =>
  grantedBy !== null && slot?.startsWith('Weapon ') === true;

/** `steps` are the changes since the import, in any order. */
export const assumedSets = (build: Text, steps: readonly Step[]): AssumedSets => {
  const chosen = new Set(steps.flatMap(chosenIn));
  const keys = keysOf(build);
  return {
    isAssumed: (group) =>
      group.weaponSets !== null &&
      !isOfWeapon(group) &&
      !chosen.has(keys[group.position - 1] ?? ''),
    isWhole: steps.every(({ before }) => before !== null),
  };
};

/** Null for a build of no character: who saved it chose its sets. */
export const assumedSetsOf = async (
  build: PobBuild,
  builds: Pick<BuildStore, 'get'>,
): Promise<Result<AssumedSets | null, Refusal>> =>
  stored(async () => {
    const steps: Step[] = [];
    const seen = new Set([build.id]);
    let at = build;
    while (at.source.kind === 'change') {
      const { parent, changes } = at.source;
      // A chain can close on itself, as `originOf` (held-build.ts) says.
      const before = seen.has(parent) ? null : await builds.get(parent);
      steps.push({ before, after: at, changes });
      if (before === null) {
        break;
      }
      seen.add(parent);
      at = before;
    }
    // The points of a character go along with every build made of it, also when the import is held no more.
    const isCharacter =
      at.source.kind === 'import' ||
      (at.source.kind === 'change' && build.pointsAtLeast !== undefined);
    return isCharacter ? assumedSets(build, steps) : null;
  });
