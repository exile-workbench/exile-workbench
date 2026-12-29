// The best subset: an item whose worth sits in a few of its lines. Rung 0's page prices it when it can. Otherwise the item
// is asked once without each line at rung 0's own mins, and the dearest subset is its price: it carries everything each
// subset carries. Nothing is loosened or dropped further. The searches are floor-sweep.ts's.
import { headlineAsk } from '../band/headline.ts';
import { summarise } from '../band/summarise.ts';
import { FETCH_LIMIT, MIN_COMPARABLES } from '../constants.ts';
import { isSent } from '../query/stat-rows.ts';
import { dropOrder } from '../rank/drop-order.ts';
import type { Answer, CallError, Command, PricingInput } from '../types.ts';
import { completePage } from './anchor-take.ts';
import { fetchStep } from './commands.ts';
import {
  sweepSubsets,
  takeCandidate,
  type Candidate,
  type FloorContext,
  type FloorRung,
} from './floor-sweep.ts';
import type { RunState } from './state.ts';

type BestSubset =
  | { readonly kind: 'held'; readonly rung: FloorRung; readonly fetchFailures: number }
  | { readonly kind: 'error'; readonly error: CallError; readonly fetchFailures: number };

/** The subset with the most usable asks, the first of a tie; null when none has a match. */
const fullestOf = (state: RunState, subsets: readonly Candidate[]): Candidate | null =>
  subsets
    .map((subset, index) => ({ subset, kept: state.floorSubsets[index]?.comparables ?? 0 }))
    .filter(({ subset }) => subset.rung.total > 0)
    .toSorted((a, b) => b.kept - a.kept)[0]?.subset ?? null;

/** `ctx.held` is rung 0. The rung answered is the one the run ends on, priced or not. */
export function* bestSubset(
  state: RunState,
  input: PricingInput,
  ctx: FloorContext,
): Generator<Command, BestSubset, Answer> {
  const { held } = ctx;
  let failures = 0;
  if (held.queryId !== null && held.total >= MIN_COMPARABLES) {
    const page = completePage(
      yield* fetchStep(state, held.queryId, held.ids.slice(0, FETCH_LIMIT)),
    );
    if (page !== null && summarise(page, ctx).status === 'ok') {
      return { kind: 'held', rung: held, fetchFailures: 0 };
    }
    failures = page === null ? 1 : 0;
  }
  const activeBefore = [...state.active];
  const swept = yield* sweepSubsets(state, input, {
    ctx,
    rule: {
      candidates: dropOrder(state.active.filter(isSent), state.keyOf),
      kind: 'subset',
      verdict: 'dearest',
      worthOf: (summary) => headlineAsk(summary, state.policy.headline),
      weighsTopUp: true,
    },
  });
  const fetchFailures = failures + swept.fetchFailures;
  if (swept.kind === 'error') {
    return { ...swept, fetchFailures };
  }
  if (swept.kind === 'floor') {
    return { kind: 'held', rung: swept.rung, fetchFailures };
  }
  const fullest = fullestOf(state, swept.subsets);
  if (fullest === null) {
    return { kind: 'held', rung: held, fetchFailures };
  }
  takeCandidate(state, activeBefore, fullest);
  return { kind: 'held', rung: fullest.rung, fetchFailures };
}
