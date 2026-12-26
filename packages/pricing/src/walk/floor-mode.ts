// R20: floor mode (`src/Ladder/Suggest/SuggestLadder.Walk.cs:362-374, 457-472`,
// `src/Ladder/Suggest/StatRanking.cs:63-67`). It starts when nothing droppable is left, no identity roll is left
// to relax, the market is thin and the anchor page holds no stranger. A floor rung records its label in
// `droppedIdentity` and adds no `rungs` row.
import { isMine } from '../band/own-listings.ts';
import { MIN_COMPARABLES } from '../constants.ts';
import { droppableSet } from '../rank/drop-order.ts';
import type { StatFilter } from '../types.ts';
import type { RunState } from './state.ts';

/** The floor tape's name for a stat: an enchant and an explicit of one stat share their text. */
export const floorLabelOf = (stat: StatFilter): string =>
  (stat.tradeIds[0] ?? '').startsWith('enchant.') ? `${stat.text} (enchant)` : stat.text;

/** R19: taking the roll presence-only moves a bound (a min that is not 0, or any max). -0 is 0, NaN moves. */
export const presenceMovesABound = (roll: StatFilter['roll']): boolean =>
  roll !== null && ((roll.min !== null && roll.min !== 0) || roll.max !== null);

/** The anchor page holds a stranger: a taken anchor that did not fail, its page held, one listing not own. */
export const anchorHasStranger = (
  state: Pick<RunState, 'anchor' | 'pages'>,
  ownAccounts: readonly string[],
): boolean => {
  const anchor = state.anchor;
  if (anchor === null || anchor.failed) {
    return false;
  }
  const page = state.pages.get(anchor.queryId);
  return page !== undefined && page.some((listing) => !isMine(listing, ownAccounts));
};

/** The walk's facts R20 reads beside the state. */
type FloorEntry = {
  /** The total of the rung the walk holds. */
  readonly total: number;
  readonly ownAccounts: readonly string[];
};

/** R20's four conditions. The walk keeps floor mode once entered. */
export const shouldEnterFloor = (
  state: Pick<RunState, 'active' | 'keyOf' | 'anchor' | 'pages'> &
    Partial<Pick<RunState, 'policy'>>,
  entry: FloorEntry,
): boolean =>
  droppableSet(state.active, state.keyOf, state.policy).length === 0 &&
  !state.active.some((stat) => presenceMovesABound(stat.roll)) &&
  entry.total < MIN_COMPARABLES &&
  !anchorHasStranger(state, entry.ownAccounts);

/** A floor rung: each dropped stat's label in `droppedIdentity`, no `rungs` row (R20, R23). */
export const recordFloorRung = (
  state: Pick<RunState, 'droppedIdentity'>,
  dropped: readonly StatFilter[],
): void => {
  for (const stat of dropped) {
    state.droppedIdentity.push(floorLabelOf(stat));
  }
};
