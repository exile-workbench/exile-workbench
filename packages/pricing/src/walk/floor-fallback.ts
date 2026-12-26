// R22: the presence-only fallback (`src/Ladder/Suggest/SuggestLadder.Floor.cs:192-259`). When no subset
// priced, one search drops the head candidate with every remaining identity stat presence-only. A priced
// answer is the floor with `presenceOnly: true`; an unpriced one restores the whole pre-sweep state.
import type { Trade2Listing } from '@exile-workbench/contracts';
import { summarise } from '../band/summarise.ts';
import { FETCH_LIMIT } from '../constants.ts';
import { dropOrder } from '../rank/drop-order.ts';
import type { Answer, Command, PricingInput, StatFilter } from '../types.ts';
import { completePage } from './anchor-take.ts';
import { budgetNow } from './budget.ts';
import { fetchStep } from './commands.ts';
import { floorLabelOf } from './floor-mode.ts';
import {
  floorSearch,
  heldOf,
  markFloorStep,
  type FloorContext,
  type FloorOutcome,
  type FloorRung,
} from './floor-sweep.ts';
import type { RunState } from './state.ts';

/** A stat the run relaxed by roll, at presence only (min and max absent). */
const presenceOnly = (state: RunState, stat: StatFilter): StatFilter => {
  if (!state.identityRolls.has(stat) || stat.roll === null) {
    return stat;
  }
  if (stat.roll.min === null && stat.roll.max === null) {
    return stat;
  }
  return { ...stat, roll: { ...stat.roll, min: null, max: null } };
};

/** The fallback's page: one held already, else its first `FETCH_LIMIT` ids; null for a failed fetch (R40). */
function* fallbackPage(
  state: RunState,
  rung: FloorRung,
): Generator<Command, readonly Trade2Listing[] | null, Answer> {
  if (rung.queryId === null || rung.total <= 0 || rung.ids.length === 0) {
    return [];
  }
  const held = state.pages.get(rung.queryId);
  if (held !== undefined) {
    return held;
  }
  const page = completePage(yield* fetchStep(state, rung.queryId, rung.ids.slice(0, FETCH_LIMIT)));
  if (page !== null) {
    state.pages.set(rung.queryId, [...page]);
  }
  return page;
}

/** The priced fallback: the head is given up and the floor is presence-only. */
const takeFallback = (state: RunState, head: StatFilter, rung: FloorRung): void => {
  state.droppedMods.push(head.text);
  state.droppedIdentity.push(floorLabelOf(head));
  // The given-up stat is not in the final query at all, so it is not carried presence-only.
  const relaxedAt = state.relaxedIdentity.indexOf(head.text);
  if (relaxedAt >= 0) {
    state.relaxedIdentity.splice(relaxedAt, 1);
  }
  state.floorPresenceOnly = true;
  markFloorStep(state, rung);
};

/**
 * Runs after `floorSweep` answered `unpriced`: `state.active` is the pre-sweep set, `ctx.held` the pre-sweep
 * rung. Never `not-entered`: with no candidate or no search left it restores and answers `unpriced`.
 */
export function* floorFallback(
  state: RunState,
  input: PricingInput,
  ctx: FloorContext,
): Generator<Command, FloorOutcome, Answer> {
  const activeBefore = [...state.active];
  const head = dropOrder(activeBefore, state.keyOf)[0];
  let fetchFailures = 0;
  if (head !== undefined && budgetNow(state) - state.spend.searches >= 1) {
    state.active = activeBefore
      .filter((stat) => stat !== head)
      .map((stat) => presenceOnly(state, stat));
    const bought = yield* floorSearch(state, input, {
      kind: 'floor-subset',
      dropped: [floorLabelOf(head)],
      softened: state.active
        .filter((stat) => state.identityRolls.has(stat))
        .map((stat) => stat.text),
      factor: 0,
    });
    if (bought !== 'over-budget' && 'error' in bought) {
      state.active = activeBefore;
      return { kind: 'error', error: bought.error, fetchFailures };
    }
    const page = bought === 'over-budget' ? [] : yield* fallbackPage(state, bought);
    if (page === null) {
      fetchFailures += 1;
    }
    if (bought !== 'over-budget' && summarise(page ?? [], ctx).band !== null) {
      takeFallback(state, head, bought);
      return { kind: 'floor', rung: heldOf(bought), fetchFailures };
    }
  }
  // Still nothing: the pre-sweep active set, rolls, search, request and totals come back.
  state.active = activeBefore;
  return { kind: 'unpriced', rung: ctx.held, fetchFailures };
}
