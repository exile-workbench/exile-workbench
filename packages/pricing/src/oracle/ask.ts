// S13 R32, R33, R37: asking the count oracle at the first single-drop decision (`SuggestLadder.Interactive.cs:163-258`).
// One count(F-1) search and one fetch of its first 10 ids, through the walk's own commands, so the driver and the bank
// send them. The held rung, `queryBody` and the comparables never see the oracle's page.
import type {
  CountOracle,
  CountVote,
  ListingId,
  Trade2SearchBody,
} from '@exile-workbench/contracts';
import { droppableSet } from '../rank/drop-order.ts';
import { classify } from '../run/classify.ts';
import type { Answer, CallError, Command, StatFilter } from '../types.ts';
import { budgetNow } from '../walk/budget.ts';
import { fetchStep, searchStep, totalOf } from '../walk/commands.ts';
import type { FloorRung } from '../walk/floor-sweep.ts';
import type { RunState } from '../walk/state.ts';
import { countOracleBody, strippedTradeId } from './body.ts';
import { oracleFill, oracleSkip } from './fill.ts';
import type { PseudoReader } from './listing-read.ts';
import { dominantMissing, fillFilterOf, type FillFilter } from './vote.ts';

/** trade2 fetches at most 10 ids per call (verified live 12.08.2026, pricer wiki `trade-api/endpoints.md`). */
const PAGE = 10;

export type OracleAnswer =
  | { readonly kind: 'observed'; readonly observation: CountOracle | CountVote }
  | { readonly kind: 'error'; readonly error: CallError };

type OracleContext = {
  readonly held: FloorRung;
  readonly droppable: readonly StatFilter[];
  readonly reader: PseudoReader | null;
};

const skipped = (guess: string, spent: number, skip: string): OracleAnswer => ({
  kind: 'observed',
  observation: { guess, spent, skipped: skip },
});

const messageOf = (error: CallError): string =>
  error.kind === 'trade-error' ? error.message : error.detail;

/** The moved filters of the count group the body holds, their bounds read from the wire filters. */
const fillFiltersOf = (body: Trade2SearchBody, fill: readonly string[]): FillFilter[] => {
  const key = fill.join('\n');
  for (const group of body.query.stats ?? []) {
    const filters: readonly unknown[] = Array.isArray(group['filters']) ? group['filters'] : [];
    const read = filters.map(fillFilterOf);
    if (group['type'] === 'count' && read.map((f) => f.id).join('\n') === key) {
      return read;
    }
  }
  return fill.map((id) => ({ id, min: null, max: null }));
};

/** The search's failure: a trade error ends the oracle as a skip, every other failure is the walk's (R37). */
const searchFailed = (guess: string, error: CallError): OracleAnswer =>
  classify({ ok: false, error }, 'search', () => 0).kind === 'trade-error'
    ? skipped(guess, 1, `error: ${messageOf(error)}`)
    : { kind: 'error', error };

const fetchFailed = (answer: Answer): string | null => {
  if (!answer.ok) {
    return messageOf(answer.error);
  }
  if ('answer' in answer.value) {
    return 'a fetch was answered with a search result';
  }
  if (!answer.value.complete) {
    return answer.value.error === null
      ? 'the fetch did not complete'
      : messageOf(answer.value.error);
  }
  return null;
};

type Asked = {
  readonly guess: string;
  readonly body: {
    readonly body: Trade2SearchBody;
    readonly text: string;
    readonly fill: readonly string[];
  };
  readonly reader: PseudoReader | null;
};

/** The search, the fetch and the vote of one count body. */
function* voteOn(state: RunState, asked: Asked): Generator<Command, OracleAnswer, Answer> {
  const { guess, body } = asked;
  const rowsBefore = state.steps.length;
  const searched = yield* searchStep(state, body, {
    kind: 'oracle',
    dropped: null,
    softened: null,
    factor: null,
  });
  if (searched === 'over-budget') {
    return skipped(guess, 0, 'budget');
  }
  const row = state.steps[rowsBefore];
  if (row !== undefined) {
    row.oracle = { fill: body.fill.length, named: null };
  }
  if (!searched.ok) {
    return searchFailed(guess, searched.error);
  }
  if (!('answer' in searched.value)) {
    throw new Error('a search was answered with a fetch outcome');
  }
  const result = searched.value;
  const ids: readonly ListingId[] = result.answer.result.slice(0, PAGE);
  const queryId = result.answer.id;
  const fetched: Answer =
    queryId === undefined || ids.length === 0
      ? {
          ok: true,
          value: {
            listings: [],
            missing: [],
            unasked: [],
            complete: true,
            error: null,
            warnings: [],
            archived: [],
          },
        }
      : yield* fetchStep(state, queryId, ids);
  const failed = fetchFailed(fetched);
  if (failed !== null || !fetched.ok || 'answer' in fetched.value) {
    return skipped(guess, 1, `error: ${failed ?? 'unreadable fetch'}`);
  }
  const page = fetched.value.listings;
  const vote = dominantMissing(page, fillFiltersOf(body.body, body.fill), asked.reader);
  const observation: CountVote = {
    guess,
    spent: 1,
    total: totalOf(result),
    page: page.length,
    votes: vote.votes,
    ...(vote.basis === null ? {} : { basis: vote.basis }),
    abstained: vote.abstained,
    named: vote.id,
    ...(vote.id === null ? {} : { agreed: vote.id === guess }),
  };
  state.oracleAnswered.set(body.text, observation);
  return { kind: 'observed', observation };
}

/**
 * R27-R37: the oracle over the held rung. The skips of R30 spend nothing; a body this run already asked answers its
 * stored observation and yields nothing (R32).
 */
export function* askOracle(
  state: RunState,
  ctx: OracleContext,
): Generator<Command, OracleAnswer, Answer> {
  const guess = strippedTradeId(ctx.droppable[0]?.tradeIds[0] ?? '');
  const fill = oracleFill(ctx.droppable, ctx.reader);
  const skip = oracleSkip({
    guess,
    searches: state.spend.searches,
    budget: budgetNow(state),
    total: ctx.held.total,
    fill,
    background: state.background,
  });
  if (skip !== null) {
    return skipped(guess, 0, skip);
  }
  const body = countOracleBody(ctx.held.request.body, new Set(fill));
  if (body === null) {
    return skipped(guess, 0, 'no-count-body');
  }
  const known = state.oracleAnswered.get(body.text);
  if (known !== undefined) {
    return { kind: 'observed', observation: known };
  }
  return yield* voteOn(state, { guess, body, reader: ctx.reader });
}

/** The last tape row of kind `oracle`: the row this run's one oracle search recorded. */
const oracleRow = (state: RunState): RunState['steps'][number] | undefined => {
  for (let at = state.steps.length - 1; at >= 0; at -= 1) {
    const row = state.steps[at];
    if (row?.kind === 'oracle') {
      return row;
    }
  }
  return undefined;
};

/** `drop`: the droppable stat the oracle named (R36), null to drop the head. `error`: the walk's (R37). */
type AtDrop =
  | { readonly kind: 'drop'; readonly named: StatFilter | null }
  | { readonly kind: 'error'; readonly error: CallError };

/**
 * R27, R36: the oracle at the first single-drop decision over the held rung. The observation is the run's; a named
 * droppable stat (by stripped trade id) is the one to drop, and the oracle row's `named` becomes its text.
 */
export function* oracleAtDrop(
  state: RunState,
  held: FloorRung,
): Generator<Command, AtDrop, Answer> {
  const droppable = droppableSet(state.active, state.keyOf, state.policy);
  const answer = yield* askOracle(state, { held, droppable, reader: state.pseudoReader });
  if (answer.kind === 'error') {
    return answer;
  }
  // lift-verified 2026-10-31 no-param-reassign fires once without it
  // eslint-disable-next-line no-param-reassign -- S4's RunState is the run's one mutable record, as the walk/** override allows
  state.countOracle = answer.observation;
  const named = 'named' in answer.observation ? answer.observation.named : null;
  const stat =
    named === null
      ? undefined
      : droppable.find((candidate) => strippedTradeId(candidate.tradeIds[0] ?? '') === named);
  if (stat === undefined) {
    return { kind: 'drop', named: null };
  }
  const row = oracleRow(state);
  if (row?.oracle !== undefined) {
    row.oracle = { ...row.oracle, named: stat.text };
  }
  return { kind: 'drop', named: stat };
}
