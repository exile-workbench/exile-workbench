// The walk's two generator helpers: each yields one `Command` and returns its `Answer`. A search is
// counted and its tape row pushed before it is yielded, and one past the budget is never yielded.
// A body or id list the run already holds is answered from the run's cache at 0 spend.
import type { CurrencyId, ListingId, QueryId, Trade2SearchBody } from '@exile-workbench/contracts';
import { excludeIds } from '../band/exclusions.ts';
import type { Answer, Command, Trade2FetchOutcome, Trade2SearchResult } from '../types.ts';
import { budgetNow } from './budget.ts';
import type { RunState } from './state.ts';
import { recordStep, type StepRow } from './tape.ts';

/** A body with the exact JSON text sent. */
export type SearchRequest = {
  readonly body: Trade2SearchBody;
  readonly text: string;
};

/** What the rung changed: the tape row before its index, mods and total. */
export type StepLabel = Pick<StepRow, 'kind' | 'dropped' | 'softened' | 'factor'> & {
  /** The drop the count oracle named. */
  readonly byOracle?: true;
  /** The one currency a sweep asked for. */
  readonly currency?: CurrencyId;
};

/** What a command reads and writes of the run (a replay holds no more). */
export type CallState = Pick<RunState, 'spend' | 'steps' | 'answered' | 'fetched' | 'excluded'>;

/** `over-budget`: nothing was counted, recorded or yielded. */
export type SearchOutcome = Answer | 'over-budget';

const isSearchResult = (
  value: Trade2SearchResult | Trade2FetchOutcome,
): value is Trade2SearchResult => 'answer' in value;

/** Counts, records and sends one search no cache holds; `sweep` marks a currency sweep's. */
export function* sendSearch(
  state: CallState,
  request: SearchRequest,
  row: StepLabel & Pick<StepRow, 'mods'> & { readonly sweep?: true },
): Generator<Command, Answer, Answer> {
  const { sweep, ...label } = row;
  state.spend.searches += 1;
  const step = recordStep(state, { ...label, total: null, verdict: null });
  const answer = yield {
    kind: 'search',
    body: request.body,
    text: request.text,
    ...(sweep === undefined ? {} : { sweep }),
  };
  if (!answer.ok || !isSearchResult(answer.value)) {
    return answer;
  }
  // Every phase, the tape and the cache read the search with the excluded ids out.
  const result = excludeIds(answer.value, state.excluded);
  step.total = result.answer.total;
  state.answered.set(request.text, result);
  return { ok: true, value: result };
}

export function* searchStep(
  state: RunState,
  request: SearchRequest,
  label: StepLabel,
): Generator<Command, SearchOutcome, Answer> {
  const cached = state.answered.get(request.text);
  if (cached !== undefined) {
    return { ok: true, value: cached };
  }
  // A currency sweep has its own allowance and never takes a rung's search.
  if (state.spend.searches - state.sweep.searches >= budgetNow(state)) {
    return 'over-budget';
  }
  return yield* sendSearch(state, request, { ...label, mods: state.active.length });
}

/** An unknown total reads as the ids the search named, a lower bound; no ids reads 0. */
export const totalOf = (result: Trade2SearchResult): number =>
  result.answer.total ?? result.answer.result.length;

const idsKey = (ids: readonly ListingId[]): string => ids.join(',');

/** The ids of one page, and whether a currency sweep asks for them. */
type PageRequest = {
  readonly queryId: QueryId;
  readonly ids: readonly ListingId[];
  readonly sweep?: true;
};

export function* fetchPage(
  state: CallState,
  request: PageRequest,
): Generator<Command, Answer, Answer> {
  const { ids } = request;
  const key = idsKey(ids);
  const cached = state.fetched.get(key);
  if (cached !== undefined) {
    const outcome: Trade2FetchOutcome = {
      listings: cached,
      missing: [],
      unasked: [],
      complete: true,
      error: null,
      warnings: [],
      archived: [],
    };
    return { ok: true, value: outcome };
  }
  state.spend.fetches += 1;
  const answer = yield { kind: 'fetch', ...request };
  if (answer.ok && !isSearchResult(answer.value) && answer.value.complete) {
    state.fetched.set(key, [...answer.value.listings]);
  }
  return answer;
}

export function* fetchStep(
  state: CallState,
  queryId: QueryId,
  ids: readonly ListingId[],
): Generator<Command, Answer, Answer> {
  return yield* fetchPage(state, { queryId, ids });
}
