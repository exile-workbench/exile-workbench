// Another state of the build as a place to measure in: what it is asked by, and what a change, made for the build as it is given, is there.
import type { BuildFacts, Change, SkillGroup } from '../engine/protocol.ts';
import { gemsPlacedIn } from './gem-places.ts';
import { undoneBy } from './undone.ts';

/** A state of the build as it is asked for: its name in words and the changes that make it. */
export type AskedState = { readonly name: string; readonly changes: readonly Change[] };

/** A state that was measured, and what it was measured with beside its changes: every row in it stands on that. */
export type StateMeasured = { readonly state: string; readonly assumed: readonly string[] };

/** Changes as they are named in a state, or why they cannot be made there. */
export type ChangesThere = { readonly changes: readonly Change[] } | { readonly why: string };

/** Why the changes would leave the state they are measured in, null when they do not. */
export const leavesState = (
  state: readonly Change[],
  changes: readonly Change[],
): string | null => {
  const what = undoneBy(state, changes);
  return what === null ? null : `it sets ${what} otherwise than this state does`;
};

/** The first gem of a group stays while its others are changed. */
const markOf = ({ slot, grantedBy, gems }: SkillGroup): string =>
  JSON.stringify([slot, grantedBy, gems[0]?.name]);

type Groups = ReadonlyMap<number, SkillGroup>;

const groupsOf = ({ skillGroups }: BuildFacts): Groups =>
  new Map(skillGroups.map((group) => [group.position, group]));

const idsOf = ({ passives }: BuildFacts): ReadonlySet<number> =>
  new Set(passives.allocated.map(({ id }) => id));

/** The place among the skills of its group that a change goes by, null when it goes by none. */
const skillPlaceOf = (change: Change): number | null => {
  if (change.kind === 'main-skill') {
    return change.skill;
  }
  if (change.kind !== 'skill-choices') {
    return null;
  }
  const { part, stages, minion, minionSkill, secondEffect, skill } = change;
  const isChosen = [part, stages, minion, minionSkill, secondEffect].some((c) => c !== undefined);
  return isChosen ? skill : null;
};

const whyMisplaced = (
  change: Change,
  { groups, groupsThere }: Readonly<Record<'groups' | 'groupsThere', Groups>>,
): string | null => {
  if (!('group' in change) || change.group === 'all') {
    return null;
  }
  const [given, there] = [groups.get(change.group), groupsThere.get(change.group)];
  if ((given && markOf(given)) !== (there && markOf(there))) {
    return 'the skill group it changes is not at its place in this state';
  }
  const at = skillPlaceOf(change);
  if (at === null || given?.skills[at - 1] === there?.skills[at - 1]) {
    return null;
  }
  const [asked = 'no skill', found = 'no skill'] = [given?.skills[at - 1], there?.skills[at - 1]];
  return `it goes by ${asked}, and in this state ${found} stands at the place of that skill`;
};

/**
 * What a list of changes is in the state. A change names a skill group, a skill and a gem by their places and a passive by its way from
 * the tree, all of the build as it is given: in a state with others the engine would take what stands there.
 */
export const placedIn = (
  { given, there }: Readonly<Record<'given' | 'there', BuildFacts>>,
  state: readonly Change[],
): ((changes: readonly Change[]) => ChangesThere) => {
  const [groups, groupsThere] = [groupsOf(given), groupsOf(there)];
  const counts = new Map([...groups].map(([position, { gems }]) => [position, gems.length]));
  const idsThere = idsOf(there);
  const isTreeKept = [...idsOf(given)].every((id) => idsThere.has(id));
  return (changes) => {
    const why = changes
      .map((change) => whyMisplaced(change, { groups, groupsThere }))
      .find((each) => each !== null);
    if (why !== undefined) {
      return { why };
    }
    if (!isTreeKept && changes.some((c) => c.kind === 'passive' && c.act === 'add')) {
      return {
        why: 'the way to the passive starts from the tree of the build as it is given, and this state has another tree',
      };
    }
    const placed = gemsPlacedIn({ counts, state }, changes);
    return placed === null
      ? { why: 'the gem it changes is not in its skill group in this state' }
      : { changes: placed };
  };
};
