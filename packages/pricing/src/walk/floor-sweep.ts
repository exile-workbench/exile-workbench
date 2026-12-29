// The floor sweep (`src/Ladder/Suggest/SuggestLadder.Floor.cs:37-190`). Each candidate is left out once
// with every identity roll back at its softened value; the floor is the subset with the highest measured
// band_low, as the item carries everything each subset carries. One search stays reserved for the final fetch. The winner is
// checked for asks the site's currency order hides: a low that falls under another subset's loses to it.
// `sweepSubsets` is the same search over any candidates and any worth (best-subset.ts).
import {
  ChaosSchema,
  type Chaos,
  type QueryId,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { summarise, type Summary, type SummaryContext } from '../band/summarise.ts';
import { FETCH_LIMIT, SUBSET_PAGE } from '../constants.ts';
import { dropOrder } from '../rank/drop-order.ts';
import type { Answer, CallError, Command, PricingInput, StatFilter } from '../types.ts';
import { completePage, type HeldRung } from './anchor-take.ts';
import { budgetNow } from './budget.ts';
import { fetchStep, searchStep, totalOf, type StepLabel } from './commands.ts';
import { sweepRung } from './currency-sweep.ts';
import { floorLabelOf, presenceMovesABound } from './floor-mode.ts';
import type { RunState } from './state.ts';

/**
 * The summary context and the rung the walk held before the sweep (restored when nothing prices); its query id is
 * null when it answered 0.
 */
export type FloorContext = SummaryContext & { readonly held: FloorRung };

/**
 * `floor`: the walk ends on `rung`. `unpriced`: the pre-sweep active set is back and `rung` is the pre-sweep
 * one. `error`: a search failed and the run ends by its class. `fetchFailures` is for the driver to count.
 */
export type FloorOutcome =
  | { readonly kind: 'not-entered' }
  | { readonly kind: 'floor'; readonly rung: HeldRung; readonly fetchFailures: number }
  | { readonly kind: 'unpriced'; readonly rung: FloorRung; readonly fetchFailures: number }
  | { readonly kind: 'error'; readonly error: CallError; readonly fetchFailures: number };

/** The winner: the highest measured low, the first of a tie, never a failed or unpriced subset. */
export const pickBestFloor = (
  subsets: readonly { readonly low: number | null; readonly failed?: boolean }[],
): number | null => {
  let best: number | null = null;
  let bestLow = 0;
  for (const [index, subset] of subsets.entries()) {
    if (subset.low === null || subset.failed === true) {
      continue;
    }
    if (best === null || subset.low > bestLow) {
      best = index;
      bestLow = subset.low;
    }
  }
  return best;
};

/** A floor rung; trade2 names no query id for an empty answer (contracts `trade2/search.ts`). */
export type FloorRung = Omit<HeldRung, 'queryId'> & { readonly queryId: QueryId | null };

/** The rung a floor page priced on: its page was fetched, so its search named a query id. */
export const heldOf = (rung: FloorRung): HeldRung => {
  if (rung.queryId === null) {
    throw new Error('a priced floor rung has no query id');
  }
  return { ...rung, queryId: rung.queryId };
};

/** The stat with its identity roll back (the softened value it carried before presence-only). */
const withIdentityRoll = (state: RunState, stat: StatFilter): StatFilter => {
  const roll = state.identityRolls.get(stat);
  if (roll === undefined || stat.roll === null) {
    return stat;
  }
  if (roll.min === stat.roll.min && roll.max === stat.roll.max) {
    return stat;
  }
  return { ...stat, roll: { ...stat.roll, min: roll.min, max: roll.max } };
};

/** A floor search over `state.active`: the rung it bought, or why it bought none. */
export function* floorSearch(
  state: RunState,
  input: PricingInput,
  label: StepLabel,
): Generator<Command, FloorRung | 'over-budget' | { readonly error: CallError }, Answer> {
  const built = state.buildRung(input, state.active);
  if (!built.ok) {
    // Rung 0 built these rows (preflight); a floor rung only leaves one out or changes a bound.
    throw new Error(`a floor rung failed to build: ${built.error.error}`);
  }
  const rowsBefore = state.steps.length;
  const answer = yield* searchStep(state, built.value, label);
  if (answer === 'over-budget') {
    return answer;
  }
  if (!answer.ok) {
    return { error: answer.error };
  }
  if (!('answer' in answer.value)) {
    throw new Error('a search was answered with a fetch outcome');
  }
  const result = answer.value;
  return {
    after: 'relaxation',
    request: built.value,
    queryId: result.answer.id ?? null,
    ids: result.answer.result,
    total: totalOf(result),
    // A body the run already searched buys no row.
    stepIndex: state.steps.length > rowsBefore ? rowsBefore : -1,
  };
}

/** The verdict on the rung's tape row. */
export const markStep = (
  state: RunState,
  rung: Pick<HeldRung, 'stepIndex'>,
  verdict: SubsetRule['verdict'],
): void => {
  const row = state.steps[rung.stepIndex];
  if (row !== undefined) {
    row.verdict = verdict;
  }
};

export type Candidate = {
  readonly stat: StatFilter;
  readonly active: readonly StatFilter[];
  readonly rung: FloorRung;
  readonly page: readonly Trade2Listing[];
};

/** What one use of the subsets searches, compares and writes on the tape. */
type SubsetRule = {
  /** The stats left out, one per search, in this order. */
  readonly candidates: readonly StatFilter[];
  readonly kind: 'floor-subset' | 'subset';
  /** The winner's verdict on the tape. */
  readonly verdict: 'floor' | 'dearest';
  /** What a subset's page is worth: the highest wins. */
  readonly worthOf: (summary: Summary) => Chaos | null;
  /** The winner is weighed again over its topped-up page, not only when a currency sweep added to it. */
  readonly weighsTopUp: boolean;
};

/** `unpriced`: the active set before the subsets is back. */
type SubsetsOutcome =
  | Extract<FloorOutcome, { kind: 'floor' | 'error' }>
  | {
      readonly kind: 'unpriced';
      readonly subsets: readonly Candidate[];
      readonly fetchFailures: number;
    };

const lowOf = ({ band }: Summary): Chaos | null =>
  band === null ? null : ChaosSchema.parse(band.low);

/** Fetches a subset's first `SUBSET_PAGE` ids; null for a failed fetch. */
function* subsetPage(
  state: RunState,
  rung: FloorRung,
): Generator<Command, readonly Trade2Listing[] | null, Answer> {
  if (rung.total <= 0 || rung.queryId === null || rung.ids.length === 0) {
    return [];
  }
  return completePage(yield* fetchStep(state, rung.queryId, rung.ids.slice(0, SUBSET_PAGE)));
}

/** StatFilter is immutable: a restored roll is a new object, so its map entries move with it. */
const moveEntries = (state: RunState, before: StatFilter, after: StatFilter): void => {
  const roll = state.identityRolls.get(before);
  if (roll !== undefined) {
    state.identityRolls.delete(before);
    state.identityRolls.set(after, roll);
  }
  const original = state.originalMins.get(before);
  if (original !== undefined) {
    state.originalMins.delete(before);
    state.originalMins.set(after, original);
  }
};

/** The winner's page topped up to `FETCH_LIMIT` with one fetch; null for a failed one. */
function* topUp(
  state: RunState,
  winner: Candidate,
): Generator<Command, readonly Trade2Listing[] | null, Answer> {
  const { ids, queryId } = heldOf(winner.rung);
  if (ids.length <= SUBSET_PAGE) {
    return winner.page;
  }
  const more = completePage(yield* fetchStep(state, queryId, ids.slice(SUBSET_PAGE, FETCH_LIMIT)));
  return more === null ? null : [...winner.page, ...more];
}

/**
 * The best subset once its page was topped up and checked for hidden asks. A sweep that lowers its low hands
 * the pick to the next best; each subset is checked once, so this ends. Null when none prices.
 */
function* sweptWinner(
  state: RunState,
  subsets: readonly Candidate[],
  over: { readonly ctx: SummaryContext; readonly rule: SubsetRule },
): Generator<Command, { readonly winner: Candidate | null; readonly failures: number }, Answer> {
  const { ctx, rule } = over;
  const checked = new Map<number, Candidate>();
  let failures = 0;
  for (;;) {
    const best = pickBestFloor(state.floorSubsets);
    const candidate = best === null ? undefined : subsets[best];
    if (best === null || candidate === undefined) {
      return { winner: null, failures };
    }
    const known = checked.get(best);
    if (known !== undefined) {
      return { winner: known, failures };
    }
    const topped = yield* topUp(state, candidate);
    failures += topped === null ? 1 : 0;
    // After a failed fetch the ten in hand stay the page.
    const page = topped ?? candidate.page;
    state.active = [...candidate.active];
    const held = { rung: heldOf(candidate.rung), page, size: FETCH_LIMIT };
    const swept = yield* sweepRung(state, held, ctx);
    checked.set(best, { ...candidate, page: swept });
    const row = state.floorSubsets[best];
    const weighed = rule.weighsTopUp ? candidate.page : page;
    if (row !== undefined && swept.some((listing) => !weighed.includes(listing))) {
      const summary = summarise(swept, ctx);
      const { comparables } = summary;
      state.floorSubsets[best] = { ...row, comparables, low: rule.worthOf(summary) };
    }
  }
}

/** The candidate's active set and its left-out stat in the run state. */
export const takeCandidate = (
  state: RunState,
  activeBefore: readonly StatFilter[],
  winner: Candidate,
): void => {
  const kept = activeBefore.filter((old) => old !== winner.stat);
  for (const [index, stat] of winner.active.entries()) {
    const before = kept[index];
    if (before !== undefined && before !== stat) {
      moveEntries(state, before, stat);
    }
  }
  state.active = [...winner.active];
  state.droppedMods.push(winner.stat.text);
  state.droppedIdentity.push(floorLabelOf(winner.stat));
  // The winning query carries the rolls again: nothing in it is presence-only.
  state.relaxedIdentity.splice(0);
};

/** Searches the active set without each candidate in turn while the budget has room, and takes the subset worth most. */
export function* sweepSubsets(
  state: RunState,
  input: PricingInput,
  over: { readonly ctx: SummaryContext; readonly rule: SubsetRule },
): Generator<Command, SubsetsOutcome, Answer> {
  const { ctx, rule } = over;
  const activeBefore = [...state.active];
  const swept: Candidate[] = [];
  let fetchFailures = 0;
  for (const stat of rule.candidates) {
    state.active = activeBefore
      .filter((other) => other !== stat)
      .map((other) => withIdentityRoll(state, other));
    const label = floorLabelOf(stat);
    const bought = yield* floorSearch(state, input, {
      kind: rule.kind,
      dropped: [label],
      softened: null,
      factor: null,
    });
    if (bought === 'over-budget') {
      break;
    }
    if ('error' in bought) {
      state.active = activeBefore;
      return { kind: 'error', error: bought.error, fetchFailures };
    }
    const page = yield* subsetPage(state, bought);
    if (page === null) {
      fetchFailures += 1;
    }
    const summary = summarise(page ?? [], ctx);
    state.floorSubsets.push({
      dropped: label,
      total: bought.total,
      comparables: summary.comparables,
      low: page === null ? null : rule.worthOf(summary),
      ...(page === null ? { failed: true } : {}),
    });
    swept.push({ stat, active: state.active, rung: bought, page: page ?? [] });
  }
  const { winner, failures } = yield* sweptWinner(state, swept, over);
  fetchFailures += failures;
  if (winner === null) {
    state.active = activeBefore;
    return { kind: 'unpriced', subsets: swept, fetchFailures };
  }
  takeCandidate(state, activeBefore, winner);
  const won = heldOf(winner.rung);
  markStep(state, won, rule.verdict);
  state.pages.set(won.queryId, [...winner.page]);
  return { kind: 'floor', rung: won, fetchFailures };
}

/**
 * Runs once, in floor mode, with no identity roll left to relax, at least 2 candidates (the active set in
 * drop order) and room for at least 2 searches. It searches the first `room - 1` candidates.
 */
export function* floorSweep(
  state: RunState,
  input: PricingInput,
  ctx: FloorContext,
): Generator<Command, FloorOutcome, Answer> {
  const room = budgetNow(state) - state.spend.searches;
  const candidates = dropOrder(state.active, state.keyOf);
  if (
    !state.floorMode ||
    state.floorSubsets.length > 0 ||
    state.active.some((stat) => presenceMovesABound(stat.roll)) ||
    candidates.length < 2 ||
    room < 2
  ) {
    return { kind: 'not-entered' };
  }
  const swept = yield* sweepSubsets(state, input, {
    ctx,
    rule: {
      candidates: candidates.slice(0, room - 1),
      kind: 'floor-subset',
      verdict: 'floor',
      worthOf: lowOf,
      weighsTopUp: false,
    },
  });
  return swept.kind === 'unpriced'
    ? { kind: 'unpriced', rung: ctx.held, fetchFailures: swept.fetchFailures }
    : swept;
}
