// Another state of the build as a place to measure in: what it is asked by, and which changes, made for the build as it is given, would land elsewhere there.
import type { BuildFacts, Change, SkillGroup } from '../engine/protocol.ts';

/** A state of the build as it is asked for: its name in words and the changes that make it. */
export type AskedState = { readonly name: string; readonly changes: readonly Change[] };

/** A state that was measured, and what it was measured with beside its changes: every row in it stands on that. */
export type StateMeasured = { readonly state: string; readonly assumed: readonly string[] };

/** The first gem of a group stays while its others are changed. */
const markOf = ({ slot, grantedBy, gems }: SkillGroup): string =>
  JSON.stringify([slot, grantedBy, gems[0]?.name]);

const marksOf = ({ skillGroups }: BuildFacts): ReadonlyMap<number, string> =>
  new Map(skillGroups.map((group) => [group.position, markOf(group)]));

const idsOf = ({ passives }: BuildFacts): ReadonlySet<number> =>
  new Set(passives.allocated.map(({ id }) => id));

/**
 * Why a change cannot be made in the state, null when it can. A change names a skill group by its position and a passive by its way
 * from the tree, both of the build as it is given: in a state with another item or tree the engine would take what stands there.
 */
export const misplacedIn = (
  given: BuildFacts,
  there: BuildFacts,
): ((changes: readonly Change[]) => string | null) => {
  const [groups, groupsThere] = [marksOf(given), marksOf(there)];
  const idsThere = idsOf(there);
  const isTreeKept = [...idsOf(given)].every((id) => idsThere.has(id));
  const isMoved = (group: number): boolean => groups.get(group) !== groupsThere.get(group);
  return (changes) => {
    const moved = changes.find(
      (change) => 'group' in change && change.group !== 'all' && isMoved(change.group),
    );
    if (moved !== undefined) {
      return 'the skill group it changes is not at its place in this state';
    }
    return !isTreeKept && changes.some((c) => c.kind === 'passive' && c.act === 'add')
      ? 'the way to the passive starts from the tree of the build as it is given, and this state has another tree'
      : null;
  };
};
