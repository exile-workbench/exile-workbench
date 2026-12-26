// The zero-market dial (R12, R13, R14): after rung 0 answers 0, soften rungs lower every active rolled min,
// each step measured from the stat's original min. `SuggestLadder.Walk.cs:182-228, 316-321`.
import type { Result } from '@exile-workbench/contracts';
import { softened, softenSteps, type SoftenPath } from '../numbers/soften.ts';
import { droppableSet } from '../rank/drop-order.ts';
import type { Answer, CallError, Command, PricingInput } from '../types.ts';
import { budgetNow } from './budget.ts';
import { searchStep } from './commands.ts';
import type { RunState } from './state.ts';

/** The total the last rung answered (null: trade2 did not say), or the error its search answered. */
export type RungTotal = Result<number | null, CallError>;

/** The total the phase starts from (rung 0's). */
export type PhaseEntry = { readonly total: number | null };

type DialStep = NonNullable<RunState['dial']>;

/** R12: chosen once after rung 0. Nothing drops before the thin schedule, so it reads the same then. */
export const dialPathOf = (
  state: Pick<RunState, 'active' | 'keyOf'> & Partial<Pick<RunState, 'policy'>>,
): 'empty' | 'identity' =>
  droppableSet(state.active, state.keyOf, state.policy).length === 0 ? 'identity' : 'empty';

/**
 * R13, R14: lowers every active rolled min to its softened original and answers the texts of the stats it
 * moved. A moved stat is replaced in `active` (StatFilter is immutable) and its original min moves to the
 * new object's key. Strict inequality is R14's "moved": NaN against NaN moves, -0 equals 0.
 */
export const softenMins = (state: RunState, dial: DialStep): string[] => {
  const moved: string[] = [];
  for (const [index, stat] of state.active.entries()) {
    const roll = stat.roll;
    if (roll?.min === null || roll?.min === undefined) {
      continue;
    }
    const original = state.originalMins.get(stat) ?? roll.min;
    state.originalMins.set(stat, original);
    const min = softened({ min: original, dp: roll.dp, step: dial.factor });
    if (min === roll.min) {
      continue;
    }
    const next = { ...stat, roll: { ...roll, min } };
    state.originalMins.delete(stat);
    state.originalMins.set(next, original);
    state.active[index] = next;
    moved.push(stat.text);
  }
  if (moved.length > 0) {
    state.loweredMins = true;
    state.dial = dial;
  }
  return moved;
};

/** R13 (25.12.2026): every held roll back at the min the game's own rounding asks for; answers the texts it moved. */
const loosenHeld = (state: RunState): string[] => {
  const moved: string[] = [];
  for (const [index, stat] of state.active.entries()) {
    if (stat.roll?.looseMin === undefined) {
      continue;
    }
    const { looseMin, ...roll } = stat.roll;
    state.active[index] = { ...stat, roll: { ...roll, min: looseMin } };
    moved.push(stat.text);
  }
  return moved;
};

/** One soften rung over the active set; `over-budget` when the budget refused it before the tape. */
export function* softenSearch(
  state: RunState,
  input: PricingInput,
  label: { readonly softened: readonly string[]; readonly factor: number },
): Generator<Command, RungTotal | 'over-budget', Answer> {
  const built = state.buildRung(input, state.active);
  if (!built.ok) {
    // Rung 0 built these rows (preflight); a soften rung changes only a min.
    throw new Error(`a soften rung failed to build: ${built.error.error}`);
  }
  const answer = yield* searchStep(state, built.value, {
    kind: 'soften',
    dropped: null,
    softened: label.softened,
    factor: label.factor,
  });
  if (answer === 'over-budget' || !answer.ok) {
    return answer;
  }
  if (!('answer' in answer.value)) {
    throw new Error('a search was answered with a fetch outcome');
  }
  return { ok: true, value: answer.value.answer.total };
}

/** What the first search asks of a roll, the game's own 10 %: the tape's factor of the held rolls' rung. */
const LOOSE_FACTOR = 0.9;

/**
 * R13 (25.12.2026): rung 0 again with the held rolls loosened and nothing else. It is no dial step: it sets neither
 * `loweredMins` nor the dial, the later steps measure from its mins and its search is beside the budget, so the walk goes
 * on as if it were rung 0.
 */
function* heldRung(
  state: RunState,
  input: PricingInput,
  entry: PhaseEntry,
): Generator<Command, RungTotal, Answer> {
  if (entry.total !== 0 || state.spend.searches >= budgetNow(state)) {
    return { ok: true, value: entry.total };
  }
  const moved = loosenHeld(state);
  if (moved.length === 0) {
    return { ok: true, value: entry.total };
  }
  state.heldSearches = 1;
  const outcome = yield* softenSearch(state, input, { softened: moved, factor: LOOSE_FACTOR });
  return outcome === 'over-budget' ? { ok: true, value: entry.total } : outcome;
}

/** R13: while the total is 0, the path has a step left and the budget has room, one soften rung per step. */
export function* dialPhase(
  state: RunState,
  input: PricingInput,
  entry: PhaseEntry,
): Generator<Command, RungTotal, Answer> {
  const path: SoftenPath = dialPathOf(state);
  const steps = softenSteps(path);
  const loosened = yield* heldRung(state, input, entry);
  if (!loosened.ok) {
    return loosened;
  }
  let total = loosened.value;
  while (
    total === 0 &&
    state.emptyStep + 1 < steps.length &&
    state.spend.searches < budgetNow(state)
  ) {
    state.emptyStep += 1;
    const factor = steps[state.emptyStep] ?? Number.NaN;
    // R14: a step that moves nothing would ask rung 0's question again; the index still advances.
    const moved = softenMins(state, { path, factor, step: state.emptyStep });
    if (moved.length === 0) {
      continue;
    }
    const outcome = yield* softenSearch(state, input, { softened: moved, factor });
    if (outcome === 'over-budget') {
      break;
    }
    if (!outcome.ok) {
      return outcome;
    }
    total = outcome.value;
  }
  return { ok: true, value: total };
}
