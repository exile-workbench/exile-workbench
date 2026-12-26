// R17: the quorum rung (`src/Ladder/Suggest/SuggestLadder.Interactive.cs:21-63`). A rung of
// MIN_COMPARABLES..TARGET_COMPARABLES-1 is fetched once at 0 searches; STOP_COMPARABLES stranger asks
// left after the MAD filter make it the answer and stop the walk.
import {
  FETCH_LIMIT,
  MIN_COMPARABLES,
  STOP_COMPARABLES,
  TARGET_COMPARABLES,
} from '../constants.ts';
import { summarise, type SummaryContext } from '../band/summarise.ts';
import type { Answer, Command } from '../types.ts';
import { completePage, type HeldRung } from './anchor-take.ts';
import { fetchStep } from './commands.ts';
import type { RunState } from './state.ts';

/**
 * `quorum`: the rung is the answer and the walk stops. `fetch-failed`: no quorum, and the caller counts
 * it in `fetchFailures` (the driver owns the count, R40). `go-on`: no quorum.
 */
type QuorumOutcome = 'quorum' | 'go-on' | 'fetch-failed';

export function* quorumCheck(
  state: RunState,
  rung: Pick<HeldRung, 'queryId' | 'ids' | 'total' | 'stepIndex'>,
  ctx: SummaryContext,
): Generator<Command, QuorumOutcome, Answer> {
  // Two decisions look at one rung: one fetch, one verdict.
  const known = state.quorumVerdicts.get(rung.queryId);
  if (known !== undefined) {
    return known ? 'quorum' : 'go-on';
  }
  if (rung.total < MIN_COMPARABLES || rung.total >= TARGET_COMPARABLES) {
    return 'go-on';
  }
  state.quorumVerdicts.set(rung.queryId, false);
  const answer = yield* fetchStep(state, rung.queryId, rung.ids.slice(0, FETCH_LIMIT));
  const page = completePage(answer);
  if (page === null) {
    return 'fetch-failed';
  }
  state.pages.set(rung.queryId, [...page]);
  // `summarise` leaves own asks out (R36) and counts the MAD survivors as comparables.
  if (summarise(page, ctx).comparables < STOP_COMPARABLES) {
    return 'go-on';
  }
  state.quorumVerdicts.set(rung.queryId, true);
  const row = state.steps[rung.stepIndex];
  if (row !== undefined) {
    row.verdict = 'quorum';
  }
  return 'quorum';
}
