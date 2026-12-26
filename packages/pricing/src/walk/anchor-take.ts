// R15: the strict anchor (`src/Ladder/Suggest/SuggestLadder.Interactive.cs:69-152`). Frozen after the
// dial, moved to the first later relaxation that answers more than 0 while its total is 0, never on a
// floor rung. A thin anchor's ids are fetched once; a failed fetch is counted and the walk goes on.
import type { ListingId, ModVectorEntry, QueryId, Trade2Listing } from '@exile-workbench/contracts';
import { FETCH_LIMIT, MIN_COMPARABLES } from '../constants.ts';
import type { Answer, Command, StatFilter } from '../types.ts';
import { fetchStep, type SearchRequest } from './commands.ts';
import type { RunState } from './state.ts';

/** A rung the walk holds: what it sent and what the search answered. */
export type HeldRung = {
  /** `dial`: rung 0 or the dial's last rung, the first take. `relaxation`: every later rung. */
  readonly after: 'dial' | 'relaxation';
  readonly request: SearchRequest;
  readonly queryId: QueryId;
  /** The search's ids with `excludeListingIds` already out (R36). */
  readonly ids: readonly ListingId[];
  /** The search's total with `excludeListingIds` already out (R36). */
  readonly total: number;
  /** The tape row (0-based) the rung was bought on. */
  readonly stepIndex: number;
};

/** The listings of a complete fetch, null for a failed one (an Err or `complete: false`, R40). */
export const completePage = (answer: Answer): readonly Trade2Listing[] | null =>
  answer.ok && 'complete' in answer.value && answer.value.complete ? answer.value.listings : null;

/** The mod identity (`src/Ladder/Suggest/ModVector.cs`): the first trade id, the text and the min. */
export const modVectorOf = (active: readonly StatFilter[]): ModVectorEntry[] =>
  active.map((stat) => ({
    id: stat.tradeIds[0] ?? null,
    text: stat.text,
    min: stat.roll?.min ?? null,
  }));

/** `fetch-failed`: the caller counts it in `fetchFailures` (the driver owns the count, R40). */
type AnchorOutcome = 'ok' | 'fetch-failed';

/** R15's numbering: -1 for the dial's last rung, 0 for rung 0, else the relaxation count. */
const anchorRungOf = (state: RunState, rung: HeldRung): number => {
  if (rung.after === 'relaxation') {
    return state.relaxations;
  }
  return state.loweredMins ? -1 : 0;
};

const takes = (state: RunState, rung: HeldRung): boolean => {
  if (state.floorMode) {
    return false;
  }
  if (rung.after === 'dial') {
    return true;
  }
  return rung.total > 0 && (state.anchor === null || state.anchor.total === 0);
};

export function* maybeTakeAnchor(
  state: RunState,
  rung: HeldRung,
): Generator<Command, AnchorOutcome, Answer> {
  if (rung.after === 'relaxation') {
    state.relaxations += 1;
  }
  if (!takes(state, rung)) {
    return 'ok';
  }
  const anchor = {
    text: rung.request.text,
    body: rung.request.body,
    queryId: rung.queryId,
    modVector: modVectorOf(state.active),
    droppedCount: state.droppedMods.length,
    loweredMins: state.loweredMins,
    total: rung.total,
    rung: anchorRungOf(state, rung),
    failed: false,
  };
  state.anchor = anchor;
  state.anchorStep = rung.stepIndex;
  if (rung.total === 0 || rung.total >= MIN_COMPARABLES || state.pages.has(rung.queryId)) {
    return 'ok';
  }
  const answer = yield* fetchStep(state, rung.queryId, rung.ids.slice(0, FETCH_LIMIT));
  const page = completePage(answer);
  if (page === null) {
    // The anchor stays taken with no page: it holds no stranger (R18-R20) and prices nothing (R31).
    anchor.failed = true;
    return 'fetch-failed';
  }
  state.pages.set(rung.queryId, [...page]);
  return 'ok';
}
