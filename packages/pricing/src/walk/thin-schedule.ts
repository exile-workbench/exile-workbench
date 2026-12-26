// The thin schedule (R16): a thin rung 0 on the empty path lowers its rolls by `STEPS_THIN` before any stat
// is dropped, each step under R14. `SuggestLadder.Walk.cs:232-246`.
import { MIN_COMPARABLES } from '../constants.ts';
import { softenSteps } from '../numbers/soften.ts';
import type { Answer, Command, PricingInput } from '../types.ts';
import { dialPathOf, softenMins, softenSearch, type PhaseEntry, type RungTotal } from './dial.ts';
import type { RunState } from './state.ts';

/** R16's window; an unknown (null) total is outside it. */
const isThin = (total: number | null): boolean =>
  total !== null && total > 0 && total < MIN_COMPARABLES;

/**
 * Runs only on the empty path, at `0 < total < MIN_COMPARABLES`, with no bound lowered. The anchor was taken
 * on rung 0 with this total above 0, so a thin rung never moves it (R15).
 */
export function* thinSchedule(
  state: RunState,
  input: PricingInput,
  entry: PhaseEntry,
): Generator<Command, RungTotal, Answer> {
  let total = entry.total;
  if (dialPathOf(state) !== 'empty' || !isThin(total) || state.loweredMins) {
    return { ok: true, value: total };
  }
  for (const [step, factor] of softenSteps('thin').entries()) {
    // "While the total stays below": a thin rung answering 0 goes on, an unknown total stops.
    if (total === null || total >= MIN_COMPARABLES) {
      break;
    }
    const moved = softenMins(state, { path: 'thin', factor, step });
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
