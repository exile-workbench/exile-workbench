// S13 R25: the noise batch (`Ladder/Suggest/SuggestLadder.Walk.cs:323-344`). After the opening and before the drop
// loop, the droppable stats whose learned key says they never bind the market are dropped in one search.
import { TARGET_COMPARABLES } from '../constants.ts';
import { droppableSet } from '../rank/drop-order.ts';
import type { Answer, CallError, Command, PricingInput, StatFilter } from '../types.ts';
import { maybeTakeAnchor } from '../walk/anchor-take.ts';
import { floorSearch, heldOf, type FloorContext, type FloorRung } from '../walk/floor-sweep.ts';
import { quorumCheck } from '../walk/quorum.ts';
import type { RunState } from '../walk/state.ts';

/** A fully learned key under this never constrained the market (`SuggestLadder.cs:40-41`). */
const NOISE_KEY = 1.3;

type NoiseOutcome =
  | { readonly kind: 'none' | 'bought'; readonly rung: FloorRung; readonly fetchFailures: number }
  | { readonly kind: 'error'; readonly error: CallError };

/** The droppable set in drop order, `learned` keys under `NOISE_KEY` only, at most active minus 2. */
export const noiseOf = (
  state: Pick<RunState, 'active' | 'keyOf'> & Partial<Pick<RunState, 'policy'>>,
): StatFilter[] =>
  droppableSet(state.active, state.keyOf, state.policy)
    .filter((stat) => {
      const keyed = state.keyOf(stat);
      return keyed.source === 'learned' && keyed.key < NOISE_KEY;
    })
    .slice(0, Math.max(0, state.active.length - 2));

/** R25: one batch search when the opening is thin, more than 2 stats are active and no quorum settles the walk. */
export function* noiseBatch(
  state: RunState,
  input: PricingInput,
  ctx: FloorContext,
): Generator<Command, NoiseOutcome, Answer> {
  const { held } = ctx;
  const none = (fetchFailures: number): NoiseOutcome => ({
    kind: 'none',
    rung: held,
    fetchFailures,
  });
  if (held.total >= TARGET_COMPARABLES || state.active.length <= 2) {
    return none(0);
  }
  let fetchFailures = 0;
  if (held.queryId !== null) {
    // The verdict is cached by query id: the drop loop's own check on this rung costs nothing more.
    const quorum = yield* quorumCheck(state, heldOf(held), ctx);
    if (quorum === 'quorum') {
      return none(0);
    }
    fetchFailures += quorum === 'fetch-failed' ? 1 : 0;
  }
  const noise = noiseOf(state);
  if (noise.length === 0) {
    return none(fetchFailures);
  }
  const texts = noise.map((stat) => stat.text);
  const active = state.active;
  const dropped = state.droppedMods.length;
  state.active = active.filter((stat) => !noise.includes(stat));
  state.droppedMods.push(...texts);
  const bought = yield* floorSearch(state, input, {
    kind: 'drop',
    dropped: texts,
    softened: null,
    factor: null,
  });
  if (bought === 'over-budget') {
    state.active = active;
    state.droppedMods.splice(dropped);
    return none(fetchFailures);
  }
  if ('error' in bought) {
    return { kind: 'error', error: bought.error };
  }
  // The anchor-if-first rule, as `settleRung` applies it; several stats moved, so no rung row and no swap guard.
  if (bought.queryId === null) {
    state.relaxations += 1;
  } else if ((yield* maybeTakeAnchor(state, heldOf(bought))) === 'fetch-failed') {
    fetchFailures += 1;
  }
  return { kind: 'bought', rung: bought, fetchFailures };
}
