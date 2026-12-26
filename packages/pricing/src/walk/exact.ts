// R39: the exact path (`src/Ladder/Suggest/ExactSuggest.cs:46-149`, `src/Workers/AgentPricer.cs:279-336`). One search,
// its first `EXACT_PAGE_SIZE` ids through the ladder's tail, no relaxation. With `fallbackWithoutStats` and a stat row
// sent, a first search that does not end `ok` buys one more search without the stat rows, which answers; the first
// search's priced stranger asks are its strict anchor (R31, R32, read by `finish`) and `state.tierFallback` says why.
import type { Result } from '@exile-workbench/contracts';
import { excludePage } from '../band/exclusions.ts';
import { isMine, ownListings } from '../band/own-listings.ts';
import { summarise, type SummaryContext } from '../band/summarise.ts';
import { EXACT_PAGE_SIZE } from '../constants.ts';
import { isSent } from '../query/stat-rows.ts';
import type { Answer, CallError, Command, PricingInput, StatFilter } from '../types.ts';
import { maybeTakeAnchor, type HeldRung } from './anchor-take.ts';
import { searchStep, totalOf } from './commands.ts';
import type { RunState } from './state.ts';
import { NO_MARKET_WARNING, tail, type Finished } from './tail.ts';

/** The run's state (built by the driver) and the summary context the tail reads. */
type ExactContext = SummaryContext & { readonly state: RunState };

/** The old exact tape's verdicts (`ExactSuggest.cs:66-72`); a stale page prices (R29, ADR-0011). */
const verdictOf = (summary: { readonly status: string }): string =>
  summary.status === 'ok' ? 'priced' : 'insufficient';

/** One exact search over `sent` and its page through the tail: `held` is null when the search named no query id. */
function* exactSearch(
  input: PricingInput,
  ctx: ExactContext,
  over: { readonly sent: readonly StatFilter[]; readonly fallbackPending?: true },
): Generator<Command, Result<Finished, CallError>, Answer> {
  const { state } = ctx;
  const { sent, ...pending } = over;
  state.active = [...sent];
  const built = state.buildRung(input, sent);
  if (!built.ok) {
    // Preflight built rung 0 from these rows; the stat-less body only leaves them out.
    throw new Error(`an exact search failed to build: ${built.error.error}`);
  }
  const rowsBefore = state.steps.length;
  const answer = yield* searchStep(state, built.value, {
    kind: 'exact',
    dropped: null,
    softened: null,
    factor: null,
  });
  if (answer === 'over-budget') {
    // Two searches never reach R11's smallest budget, and a currency sweep is not counted against it (R48).
    throw new Error('the exact path ran past the search budget');
  }
  if (!answer.ok) {
    return answer;
  }
  if (!('answer' in answer.value)) {
    throw new Error('a search was answered with a fetch outcome');
  }
  const result = answer.value;
  const queryId = result.answer.id;
  if (queryId === undefined) {
    return { ok: true, value: { kind: 'no-market', rung: null, warnings: [NO_MARKET_WARNING] } };
  }
  const held: HeldRung = {
    after: 'dial',
    request: built.value,
    queryId,
    ids: result.answer.result.slice(0, EXACT_PAGE_SIZE),
    total: totalOf(result),
    stepIndex: state.steps.length > rowsBefore ? rowsBefore : -1,
  };
  // `ExactSuggest.cs:58-61`: no id to fetch is no market, whatever the total says.
  if (held.ids.length === 0) {
    return { ok: true, value: { kind: 'no-market', rung: held, warnings: [NO_MARKET_WARNING] } };
  }
  const row = state.steps[held.stepIndex];
  const finished = yield* tail(state, {
    ...ctx,
    ...pending,
    held,
    pageSize: EXACT_PAGE_SIZE,
    // Before a sweep too: the sweep's search hands this row out (`onStep`), and no later page would.
    onPriced: (page) => {
      if (row !== undefined) {
        row.verdict = verdictOf(summarise(page, ctx));
      }
    },
  });
  return { ok: true, value: finished };
}

/** Why a no-market first search falls back (`AgentPricer.cs:311-323`), counted on its page past R36's exclusions. */
const noMarketReason = (
  finished: Extract<Finished, { kind: 'no-market' }>,
  ctx: ExactContext,
): string => {
  const fetched = finished.rung === null ? undefined : ctx.state.pages.get(finished.rung.queryId);
  if (fetched === undefined) {
    return 'other players list 0 with these properties, not enough for a price';
  }
  const page = excludePage(fetched, ctx.state.excluded);
  const own = page.filter((listing) => isMine(listing, ctx.ownAccounts)).length;
  return ownListings(page.length, own).emptied
    ? `${String(own)} for sale with these properties, all your own`
    : `${String(page.length - own)} for sale at a price in a currency with no rate`;
};

export function* exactWalk(
  input: PricingInput,
  ctx: ExactContext,
): Generator<Command, Result<Finished, CallError>, Answer> {
  const { state } = ctx;
  const sent = input.stats.filter((stat) => isSent(stat));
  const falls = input.fallbackWithoutStats && sent.length > 0;
  const first = yield* exactSearch(input, ctx, {
    sent,
    ...(falls ? { fallbackPending: true } : {}),
  });
  if (!first.ok || !falls) {
    return first;
  }
  const finished = first.value;
  if (finished.kind === 'fetch-failed') {
    return first;
  }
  if (finished.kind === 'no-market') {
    state.tierFallback = noMarketReason(finished, ctx);
  } else {
    const summary = summarise(finished.page, ctx);
    if (summary.status === 'ok') {
      return first;
    }
    const asks = summary.kept.length + summary.rejected.length;
    state.tierFallback = `other players list ${String(asks)} with these properties, not enough for a price`;
    // D185-1: the first search's priced strangers anchor the tier's band; its page is held, so no fetch.
    yield* maybeTakeAnchor(state, finished.rung);
  }
  return yield* exactSearch(input, ctx, { sent: [] });
}
