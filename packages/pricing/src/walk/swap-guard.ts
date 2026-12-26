// R23: the population-swap guard (`src/Ladder/DropOrder.cs:333-334`, `SuggestLadder.Walk.cs:475-517`). A rung
// that multiplied the market did not relax the query, it replaced the item: its measurement stays, its
// population is refused.
import type { PopulationSwap } from '@exile-workbench/contracts';
import { POPULATION_SWAP_RATIO } from '../constants.ts';
import { valueKeyOf } from '../liquidity/value-key.ts';
import type { StatFilter } from '../types.ts';
import type { RunState } from './state.ts';
import { recordRung } from './tape.ts';

/** True at a ratio of `POPULATION_SWAP_RATIO` or more from a total above 0 (the reference's division). */
export const isPopulationSwap = (before: number, after: number): boolean =>
  before > 0 && after / before >= POPULATION_SWAP_RATIO;

/** A measured single-stat rung outside floor mode. */
type MeasuredRung = {
  readonly moved: StatFilter;
  readonly totalBefore: number;
  readonly totalAfter: number;
  /** The rung's tape row (0-based), -1 when a cached body bought none. */
  readonly stepIndex: number;
};

/**
 * Adds the rung's `rungs` row; on a swap marks its tape row `swap-refused` and answers the swap, else null.
 * The caller restores the rung before and stops the walk.
 */
export const guardRung = (
  state: Pick<RunState, 'rungs' | 'steps'>,
  rung: MeasuredRung,
): PopulationSwap | null => {
  // S13 R24: the value key rides on the rung when the moved stat has one, else no member.
  const droppedKey = valueKeyOf(rung.moved);
  recordRung(state, {
    droppedId: rung.moved.tradeIds[0] ?? '',
    droppedText: rung.moved.text,
    totalBefore: rung.totalBefore,
    totalAfter: rung.totalAfter,
    ...(droppedKey === null ? {} : { droppedKey }),
  });
  if (!isPopulationSwap(rung.totalBefore, rung.totalAfter)) {
    return null;
  }
  const row = state.steps[rung.stepIndex];
  if (row !== undefined) {
    row.verdict = 'swap-refused';
  }
  return { droppedText: rung.moved.text, ratio: rung.totalAfter / rung.totalBefore };
};
