// R19: identity stats relax by roll before any is dropped (`src/Ladder/Suggest/SuggestLadder.Walk.cs:362-369,
// 426-437`). Presence-only = min and max absent; the roll it carried waits in `identityRolls` for the floor.
import { relaxOrder } from '../rank/drop-order.ts';
import type { StatFilter } from '../types.ts';
import { presenceMovesABound } from './floor-mode.ts';
import type { RunState } from './state.ts';

/**
 * The identity stats the next rung relaxes, read only while the droppable set is empty: in relax order, one
 * while the anchor page holds a stranger (each relax is measured), all of them otherwise.
 */
export const relaxTargets = (
  state: Pick<RunState, 'active' | 'keyOf'>,
  anchor: { readonly stranger: boolean },
): StatFilter[] => {
  const rolled = relaxOrder(state.active, state.keyOf).filter((stat) =>
    presenceMovesABound(stat.roll),
  );
  return anchor.stranger ? rolled.slice(0, 1) : rolled;
};

/** A relaxed stat and the presence-only object that replaced it in `active`. */
export type Relaxed = { readonly before: StatFilter; readonly after: StatFilter };

/**
 * Replaces each stat with its presence-only copy (StatFilter is immutable): the copy keys its roll in
 * `identityRolls` and takes over its `originalMins` entry (Task 12).
 */
export const relaxRolls = (state: RunState, relaxing: readonly StatFilter[]): Relaxed[] =>
  relaxing.map((before) => {
    const roll = before.roll;
    if (roll === null) {
      return { before, after: before };
    }
    const after: StatFilter = { ...before, roll: { ...roll, min: null, max: null } };
    state.identityRolls.set(after, { min: roll.min, max: roll.max });
    const original = state.originalMins.get(before);
    if (original !== undefined) {
      state.originalMins.delete(before);
      state.originalMins.set(after, original);
    }
    const index = state.active.indexOf(before);
    if (index >= 0) {
      state.active[index] = after;
    }
    return { before, after };
  });

/** A refused relax rung (R23): the rolled objects come back and the copies' map entries leave. */
export const restoreRolls = (state: RunState, relaxed: readonly Relaxed[]): void => {
  for (const { before, after } of relaxed) {
    if (before === after) {
      continue;
    }
    state.identityRolls.delete(after);
    const original = state.originalMins.get(after);
    if (original !== undefined) {
      state.originalMins.delete(after);
      state.originalMins.set(before, original);
    }
  }
};
