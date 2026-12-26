// R18-R20, R23: the drop loop (`src/Ladder/Suggest/SuggestLadder.Walk.cs:354-517`). It drops the least
// price-defining stats down to 2 active, relaxes identity rolls before any identity stat drops, enters floor
// mode through `shouldEnterFloor` and hands the floor to `floorSweep` / `floorFallback`.
import type { PopulationSwap } from '@exile-workbench/contracts';
import { TARGET_COMPARABLES } from '../constants.ts';
import { oracleAtDrop } from '../oracle/ask.ts';
import { dropOrder, droppableSet } from '../rank/drop-order.ts';
import type { Answer, CallError, Command, PricingInput, StatFilter } from '../types.ts';
import { maybeTakeAnchor, type HeldRung } from './anchor-take.ts';
import { budgetNow } from './budget.ts';
import type { StepLabel } from './commands.ts';
import { floorFallback } from './floor-fallback.ts';
import {
  anchorHasStranger,
  floorLabelOf,
  recordFloorRung,
  shouldEnterFloor,
} from './floor-mode.ts';
import {
  floorSearch,
  floorSweep,
  heldOf,
  type FloorContext,
  type FloorOutcome,
  type FloorRung,
} from './floor-sweep.ts';
import { relaxRolls, relaxTargets, restoreRolls, type Relaxed } from './identity-relax.ts';
import { quorumCheck } from './quorum.ts';
import type { RunState } from './state.ts';
import { guardRung } from './swap-guard.ts';

/**
 * `held`: the walk holds `rung` (`stop` says why the loop ended). `swap-refused`: the rung before is back and
 * the walk stops. `floor`: the walk ends on the floor rung. `error`: a search failed (R40). The driver counts
 * `fetchFailures` (R40).
 */
type DropLoopOutcome =
  | {
      readonly kind: 'held';
      readonly rung: FloorRung;
      readonly stop: 'quorum' | 'ended' | 'floor-unpriced';
      readonly fetchFailures: number;
    }
  | {
      readonly kind: 'swap-refused';
      readonly rung: FloorRung;
      readonly swap: PopulationSwap;
      readonly fetchFailures: number;
    }
  | { readonly kind: 'floor'; readonly rung: HeldRung; readonly fetchFailures: number }
  | { readonly kind: 'error'; readonly error: CallError; readonly fetchFailures: number };

/** What the next rung changes. */
type RungPlan = {
  readonly relaxing: readonly StatFilter[];
  readonly dropped: readonly StatFilter[];
  /** S13 R36: the count oracle named the one dropped stat. */
  readonly byOracle?: true;
};

/** R18: 2 per search on a total of 0, 1 otherwise, every candidate after an unchanged drop with no stranger. */
const perSearchOf = (
  state: RunState,
  entry: { readonly total: number; readonly stranger: boolean; readonly candidates: number },
): number => {
  // No stranger's price to protect after an unchanged drop: the per-stat attribution is not worth a search each.
  if (!state.floorMode && state.lastDropUnconstrained && !entry.stranger) {
    return entry.candidates;
  }
  // A market still at 0 needs bigger steps to find the binding constraint inside the budget.
  return entry.total === 0 ? 2 : 1;
};

/** R18-R20: the relax or the drop of the next rung; floor mode once entered stays on. */
const planRung = (
  state: RunState,
  entry: { readonly total: number; readonly ownAccounts: readonly string[] },
): RungPlan => {
  const stranger = anchorHasStranger(state, entry.ownAccounts);
  let candidates = droppableSet(state.active, state.keyOf, state.policy);
  if (candidates.length === 0) {
    const relaxing = relaxTargets(state, { stranger });
    if (relaxing.length > 0) {
      return { relaxing, dropped: [] };
    }
    if (state.floorMode || shouldEnterFloor(state, entry)) {
      state.floorMode = true;
      candidates = dropOrder(state.active, state.keyOf);
    }
  }
  const perSearch = perSearchOf(state, {
    total: entry.total,
    stranger,
    candidates: candidates.length,
  });
  const count = state.floorMode
    ? 1
    : Math.min(perSearch, state.active.length - 2, candidates.length);
  return { relaxing: [], dropped: candidates.slice(0, Math.max(0, count)) };
};

const labelOf = (state: RunState, plan: RungPlan): StepLabel => {
  if (plan.relaxing.length > 0) {
    return {
      kind: 'identity-roll',
      dropped: null,
      softened: plan.relaxing.map((stat) => stat.text),
      factor: 0,
    };
  }
  return {
    kind: state.floorMode ? 'floor-subset' : 'drop',
    dropped: plan.dropped.map((stat) => (state.floorMode ? floorLabelOf(stat) : stat.text)),
    softened: null,
    factor: null,
    ...(plan.byOracle === true ? { byOracle: true as const } : {}),
  };
};

/** The rung before a refused one: active set (with its rolled objects), dropped mods and relaxed names. */
type Undo = {
  readonly active: StatFilter[];
  readonly dropped: number;
  readonly relaxed: number;
  readonly rolls: readonly Relaxed[];
};

const undo = (state: RunState, before: Undo): void => {
  restoreRolls(state, before.rolls);
  state.active = before.active;
  state.droppedMods.splice(before.dropped);
  state.relaxedIdentity.splice(before.relaxed);
};

/** Applies the plan to the run state and answers how to take it back. */
const applyPlan = (state: RunState, plan: RungPlan): Undo => {
  const before: Undo = {
    active: [...state.active],
    dropped: state.droppedMods.length,
    relaxed: state.relaxedIdentity.length,
    rolls: relaxRolls(state, plan.relaxing),
  };
  state.active = state.active.filter((stat) => !plan.dropped.includes(stat));
  state.droppedMods.push(...plan.dropped.map((stat) => stat.text));
  return before;
};

/** The floor: the sweep, then the fallback when no subset priced. Every entered path ends the walk. */
function* floorPhase(
  state: RunState,
  input: PricingInput,
  ctx: FloorContext,
): Generator<Command, FloorOutcome, Answer> {
  const swept = yield* floorSweep(state, input, ctx);
  if (swept.kind !== 'unpriced') {
    return swept;
  }
  const fallback = yield* floorFallback(state, input, ctx);
  if (fallback.kind === 'not-entered') {
    // `floorFallback` restores and answers `unpriced` instead; kept for the type.
    return swept;
  }
  return { ...fallback, fetchFailures: swept.fetchFailures + fallback.fetchFailures };
}

/** The stat a rung moved, when exactly one moved: a pair drop or a presence-all rung is ambiguous. */
const movedOf = (plan: RungPlan): StatFilter | undefined => {
  if (plan.relaxing.length > 0) {
    return plan.relaxing.length === 1 ? plan.relaxing[0] : undefined;
  }
  return plan.dropped.length === 1 ? plan.dropped[0] : undefined;
};

/** One rung of the loop: what the walk holds after it, or the outcome that ends the loop. */
type RungStep =
  | { readonly kind: 'next'; readonly rung: FloorRung; readonly fetchFailures: number }
  | { readonly kind: 'stop' }
  | { readonly kind: 'end'; readonly outcome: DropLoopOutcome };

/** After a bought rung: the anchor, the floor label or R23's rungs row and swap guard. */
function* settleRung(
  state: RunState,
  rung: { readonly plan: RungPlan; readonly before: Undo; readonly previous: FloorRung },
  bought: FloorRung,
): Generator<Command, RungStep, Answer> {
  let fetchFailures = 0;
  if (bought.queryId === null) {
    // `maybeTakeAnchor` counts the relaxation and takes nothing on a rung with no market.
    state.relaxations += 1;
  } else if ((yield* maybeTakeAnchor(state, heldOf(bought))) === 'fetch-failed') {
    fetchFailures += 1;
  }
  state.lastDropUnconstrained = bought.total === rung.previous.total;
  if (state.floorMode) {
    recordFloorRung(state, rung.plan.dropped);
    return { kind: 'next', rung: bought, fetchFailures };
  }
  state.relaxedIdentity.push(...rung.plan.relaxing.map((stat) => stat.text));
  const moved = movedOf(rung.plan);
  if (moved === undefined) {
    return { kind: 'next', rung: bought, fetchFailures };
  }
  const swap = guardRung(state, {
    moved,
    totalBefore: rung.previous.total,
    totalAfter: bought.total,
    stepIndex: bought.stepIndex,
  });
  if (swap === null) {
    return { kind: 'next', rung: bought, fetchFailures };
  }
  undo(state, rung.before);
  return {
    kind: 'end',
    outcome: { kind: 'swap-refused', rung: rung.previous, swap, fetchFailures },
  };
}

/** Plans, floors or buys one rung over the held `current`. */
function* oneRung(
  state: RunState,
  input: PricingInput,
  ctx: FloorContext & { readonly current: FloorRung },
): Generator<Command, RungStep, Answer> {
  const { current } = ctx;
  let plan = planRung(state, { total: current.total, ownAccounts: ctx.ownAccounts });
  if (plan.relaxing.length === 0 && plan.dropped.length === 0) {
    return { kind: 'stop' };
  }
  // S13 R27: once per run, at the first single drop outside floor mode.
  if (
    state.policy.readsCountOracle &&
    !state.floorMode &&
    plan.relaxing.length === 0 &&
    plan.dropped.length === 1 &&
    state.countOracle === null
  ) {
    const asked = yield* oracleAtDrop(state, current);
    if (asked.kind === 'error') {
      return { kind: 'end', outcome: { kind: 'error', error: asked.error, fetchFailures: 0 } };
    }
    if (asked.named !== null) {
      plan = { relaxing: [], dropped: [asked.named], byOracle: true };
    }
  }
  if (state.floorMode) {
    const floor = yield* floorPhase(state, input, { ...ctx, held: current });
    if (floor.kind === 'unpriced') {
      return {
        kind: 'end',
        outcome: {
          kind: 'held',
          rung: current,
          stop: 'floor-unpriced',
          fetchFailures: floor.fetchFailures,
        },
      };
    }
    if (floor.kind !== 'not-entered') {
      return { kind: 'end', outcome: floor };
    }
  }
  const before = applyPlan(state, plan);
  const bought = yield* floorSearch(state, input, labelOf(state, plan));
  if (bought === 'over-budget') {
    undo(state, before);
    return { kind: 'stop' };
  }
  if ('error' in bought) {
    return { kind: 'end', outcome: { kind: 'error', error: bought.error, fetchFailures: 0 } };
  }
  return yield* settleRung(state, { plan, before, previous: current }, bought);
}

/**
 * R18: runs while the held total is under `TARGET_COMPARABLES`, the budget has room, more than 2 stats are
 * active and no quorum stopped the walk. `ctx.held` is the rung the walk holds on entry.
 */
export function* dropLoop(
  state: RunState,
  input: PricingInput,
  ctx: FloorContext,
): Generator<Command, DropLoopOutcome, Answer> {
  let current: FloorRung = ctx.held;
  let fetchFailures = 0;
  while (
    current.total < TARGET_COMPARABLES &&
    state.spend.searches < budgetNow(state) &&
    state.active.length > 2
  ) {
    const quorum =
      current.queryId === null ? 'go-on' : yield* quorumCheck(state, heldOf(current), ctx);
    fetchFailures += quorum === 'fetch-failed' ? 1 : 0;
    if (quorum === 'quorum') {
      return { kind: 'held', rung: current, stop: 'quorum', fetchFailures };
    }
    const step = yield* oneRung(state, input, { ...ctx, current });
    if (step.kind === 'stop') {
      break;
    }
    if (step.kind === 'end') {
      return { ...step.outcome, fetchFailures: fetchFailures + step.outcome.fetchFailures };
    }
    current = step.rung;
    fetchFailures += step.fetchFailures;
  }
  return { kind: 'held', rung: current, stop: 'ended', fetchFailures };
}
