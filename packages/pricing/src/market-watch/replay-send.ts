// The replay send (S12b R25, R8): the source's queryBody text as one search, then one fetch of at most the first 20
// ids, both through S4's one waited refusal. The body is never rebuilt: the text is sent as stored. The page then takes
// S4's currency sweep (S4 R48) as the source run's page did, or a replay would report a market move that never happened.
import {
  parseJson,
  Trade2SearchBodySchema,
  type Game,
  type ListingId,
  type QueryId,
  type Result,
  type Trade2Listing,
  type Trade2SearchAnswer,
} from '@exile-workbench/contracts';
import type { SummaryContext } from '../band/summarise.ts';
import { FETCH_LIMIT, MAX_SWEEP_SEARCHES } from '../constants.ts';
import { policyOf } from '../policy/index.ts';
import type { SweepCurrency } from '../policy/types.ts';
import { classify, type Outcome } from '../run/classify.ts';
import { callWithWait } from '../run/refusal-wait.ts';
import type { Command, PricingDeps, Trade2FetchOutcome } from '../types.ts';
import type { SearchRequest } from '../walk/commands.ts';
import { sweepCurrencies, type SweepState } from '../walk/currency-sweep.ts';
import { newSweepRecord, type Step } from '../walk/state.ts';

export type ReplayMissKind =
  'bank-refused' | 'off' | 'session' | 'trade-error' | 'transport' | 'fetch-failed' | 'aborted';

export type ReplayMiss = { readonly kind: ReplayMissKind; readonly detail: string };

export type ReplayPage = {
  readonly search: Trade2SearchAnswer;
  /** The first page with its currency sweeps merged in. */
  readonly listings: readonly Trade2Listing[];
  readonly fetches: number;
  /** One tape row per currency sweep, in send order. */
  readonly sweeps: readonly Step[];
  /** The suspicious currencies the sweep cap left unchecked on the page. */
  readonly unchecked: readonly SweepCurrency[];
};

/** What prices the replayed page: the sweep reads it as the run's summary does. */
export type ReplayPricing = SummaryContext & { readonly game: Game };

export type ReplayDeps = Pick<PricingDeps, 'search' | 'fetch' | 'delay' | 'gateMs' | 'signal'>;

const miss = (kind: ReplayMissKind, detail: string): Result<never, ReplayMiss> => ({
  ok: false,
  error: { kind, detail },
});

const detailOf = (o: Outcome): string => ('error' in o ? JSON.stringify(o.error) : o.kind);

/** `classify`'s outcome of an answer callWithWait handed back, read as R6's miss classes. */
const missOf = (o: Exclude<Outcome, { kind: 'ok' }>): Result<never, ReplayMiss> => {
  switch (o.kind) {
    case 'wait':
      return o.partial?.error?.kind === 'refused' && o.partial.error.detail === 'background-off'
        ? miss('off', 'background-off')
        : miss('bank-refused', `${o.cause} ${String(o.retryAfterMs)}`);
    case 'rate-limited':
      return miss('bank-refused', `rate-limited ${String(o.retryAfterMs)}`);
    case 'session-refused':
      return miss('session', detailOf(o));
    case 'trade-error':
      return miss('trade-error', detailOf(o));
    case 'upstream':
      return miss('transport', detailOf(o));
    case 'failed-fetch':
      return miss('fetch-failed', JSON.stringify(o.outcome.error));
    case 'stopping':
      return miss('aborted', detailOf(o));
  }
};

/** A whole-call `wait` carries its refusal on the answer, not on a partial page. */
const offOrMiss = (
  answer: Awaited<ReturnType<typeof callWithWait>>,
  o: Exclude<Outcome, { kind: 'ok' }>,
): Result<never, ReplayMiss> =>
  !answer.ok && answer.error.kind === 'refused' && answer.error.detail === 'background-off'
    ? miss('off', 'background-off')
    : missOf(o);

type ReplayState = SweepState & { refusalsWaited: 0 | 1 };

const newReplayState = (): ReplayState => ({
  spend: { searches: 0, fetches: 0 },
  steps: [],
  answered: new Map(),
  fetched: new Map(),
  excluded: [],
  sweep: newSweepRecord(),
  refusalsWaited: 0,
});

/**
 * S4 R48 over the replayed page. A sweep that fails is a miss, never the unswept page: the source run was swept, so an
 * unswept price beside it would read as a market move.
 */
const sweepReplay = async (
  sent: {
    readonly request: SearchRequest;
    readonly search: Trade2SearchAnswer;
    readonly listings: readonly Trade2Listing[];
  },
  pricing: ReplayPricing,
  ctx: { readonly deps: ReplayDeps; readonly state: ReplayState; readonly signal: AbortSignal },
): Promise<Result<ReplayPage, ReplayMiss>> => {
  const { request, search, listings } = sent;
  const page = {
    request,
    total: search.total ?? search.result.length,
    asked: Math.min(search.result.length, FETCH_LIMIT),
    listings,
    size: FETCH_LIMIT,
    mods: null,
  };
  const { sweepCurrencies: currencies } = policyOf(pricing.game);
  const sweep = sweepCurrencies(ctx.state, page, { ...pricing, currencies });
  let step = sweep.next();
  while (step.done !== true) {
    const answer = await callWithWait(step.value, ctx);
    const outcome = classify(answer, step.value.kind, ctx.deps.gateMs);
    if (outcome.kind !== 'ok') {
      return offOrMiss(answer, outcome);
    }
    step = sweep.next(answer);
  }
  const { steps, spend, sweep: swept } = ctx.state;
  return {
    ok: true,
    value: {
      search,
      listings: step.value,
      fetches: spend.fetches,
      sweeps: steps,
      unchecked: swept.unchecked.get(request.text) ?? [],
    },
  };
};

/** The most searches one replay of `game` sends: its own and, where the policy sweeps, the sweeps' (S12b R18). */
export const maxReplaySearches = (game: Game): number =>
  1 + (policyOf(game).sweepCurrencies.length > 0 ? MAX_SWEEP_SEARCHES : 0);

export const sendReplay = async (
  queryBody: string,
  pricing: ReplayPricing,
  deps: ReplayDeps,
): Promise<Result<ReplayPage, ReplayMiss>> => {
  const body = parseJson(queryBody, Trade2SearchBodySchema, 'Trade2SearchBody');
  if (!body.ok) {
    return miss(
      'trade-error',
      `the stored queryBody does not parse: ${JSON.stringify(body.error)}`,
    );
  }
  const state = newReplayState();
  const ctx = { deps, state, signal: deps.signal };
  const search: Command = { kind: 'search', body: body.value, text: queryBody };
  state.spend.searches = 1;
  const searched = await callWithWait(search, ctx);
  const so = classify(searched, 'search', deps.gateMs);
  if (so.kind !== 'ok') {
    return offOrMiss(searched, so);
  }
  if (!('answer' in so.value)) {
    throw new Error('a search was answered with a fetch result');
  }
  const answer = so.value.answer;
  const ids: readonly ListingId[] = answer.result.slice(0, FETCH_LIMIT);
  // trade2 names no query id for an empty answer (S1 R6): nothing to fetch.
  const queryId: QueryId | undefined = answer.id;
  if (ids.length === 0 || queryId === undefined) {
    return {
      ok: true,
      value: { search: answer, listings: [], fetches: 0, sweeps: [], unchecked: [] },
    };
  }
  state.spend.fetches = 1;
  const fetched = await callWithWait({ kind: 'fetch', queryId, ids }, ctx);
  const fo = classify(fetched, 'fetch', deps.gateMs);
  if (fo.kind !== 'ok') {
    return offOrMiss(fetched, fo);
  }
  const page: Trade2FetchOutcome | null = 'listings' in fo.value ? fo.value : null;
  if (page === null) {
    throw new Error('a fetch was answered with a search result');
  }
  const request = { body: body.value, text: queryBody };
  return sweepReplay({ request, search: answer, listings: page.listings }, pricing, ctx);
};
