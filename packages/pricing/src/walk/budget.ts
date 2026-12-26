// R11: the search budget in force, re-read at every decision (`SuggestRun.cs:238-241`).
import { MAX_SEARCHES, MAX_SEARCHES_IDENTITY } from '../constants.ts';
import { droppableSet } from '../rank/drop-order.ts';
import type { RunState } from './state.ts';

type Limited = Partial<Pick<RunState, 'maxSearches' | 'heldSearches' | 'background'>>;

/**
 * The most searches the run sends in all, its sweeps included. A background run's limit is the room the bank has, so
 * nothing goes past it; any other caller's leaves out the held rolls' retry (R13), as the walk's own budget does.
 */
export const searchCap = ({ maxSearches, heldSearches, background }: Limited): number =>
  (maxSearches ?? Infinity) + (background === true ? 0 : (heldSearches ?? 0));

/**
 * `MAX_SEARCHES_IDENTITY` while the droppable set is empty, `MAX_SEARCHES` otherwise, one more once the held rolls' retry was
 * sent (R13), never past `searchCap`.
 */
export const budgetNow = (
  state: Pick<RunState, 'active' | 'keyOf' | 'sweep'> & Partial<Pick<RunState, 'policy'>> & Limited,
): number =>
  Math.min(
    (droppableSet(state.active, state.keyOf, state.policy).length === 0
      ? MAX_SEARCHES_IDENTITY
      : MAX_SEARCHES) + (state.heldSearches ?? 0),
    searchCap(state) - state.sweep.searches,
  );
