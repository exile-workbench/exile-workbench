// The tape: one `steps` row per search, numbered from 1 in send order, and a `rungs` row per
// single-stat move outside floor mode. `SuggestLadder.Walk.cs:113-125, 477-483`.
import type { RunState, Rung, Step } from './state.ts';

/** A row before it is numbered. */
export type StepRow = Omit<Step, 'index'>;

/** Appends the row with the next index and answers it, so the walk can set its total and verdict. */
export const recordStep = (state: Pick<RunState, 'steps'>, row: StepRow): Step => {
  const step: Step = { index: state.steps.length + 1, ...row };
  state.steps.push(step);
  return step;
};

export const recordRung = (state: Pick<RunState, 'rungs'>, row: Rung): void => {
  state.rungs.push(row);
};
