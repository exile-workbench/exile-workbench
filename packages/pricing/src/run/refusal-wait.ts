// R44, R44a: one walk command sent through `deps`, with the run's one waited refusal. Search and fetch share
// the wait. The walk counted the command before yielding it, so the resend adds nothing to the spend.
// An answer handed back that still classifies as `wait` was not waited: the driver ends the run `budget`.
import type { ListingId } from '@exile-workbench/contracts';
import { MAX_REFUSAL_WAIT_MS, REFUSALS_WAITED_PER_RUN } from '../constants.ts';
import type { Answer, Command, PricingDeps, Trade2FetchOutcome } from '../types.ts';
import type { RunState } from '../walk/state.ts';
import { classify } from './classify.ts';
import { mergePages } from './merge-pages.ts';

type WaitContext = {
  readonly deps: Pick<PricingDeps, 'search' | 'fetch' | 'delay' | 'gateMs'>;
  readonly state: Pick<RunState, 'spend' | 'refusalsWaited'>;
  readonly signal: AbortSignal;
};

const send = async (command: Command, ctx: WaitContext): Promise<Answer> =>
  command.kind === 'search'
    ? ctx.deps.search(command.text, ctx.signal)
    : ctx.deps.fetch(command.queryId, command.ids, ctx.signal);

/** R44: a wait is left, a paid call came before this one (already counted), and the ask fits. */
const canWait = (
  state: WaitContext['state'],
  retryAfterMs: number | null,
): retryAfterMs is number => {
  const paidBefore = state.spend.searches + state.spend.fetches - 1;
  return (
    state.refusalsWaited < REFUSALS_WAITED_PER_RUN &&
    paidBefore > 0 &&
    retryAfterMs !== null &&
    retryAfterMs <= MAX_REFUSAL_WAIT_MS
  );
};

/** R44a: the stopped page joined with the resend of its `unasked` ids, in the requested order. */
const joinResend = (
  requestedIds: readonly ListingId[],
  first: Trade2FetchOutcome,
  second: Answer,
): Answer => {
  if (!second.ok) {
    return { ok: true, value: { ...first, error: second.error } };
  }
  const resent = second.value;
  if (!('complete' in resent)) {
    throw new Error('a fetch was answered with a search result');
  }
  return {
    ok: true,
    value: {
      listings: mergePages(requestedIds, first.listings, resent.listings),
      missing: [...first.missing, ...resent.missing],
      unasked: resent.unasked,
      complete: resent.complete,
      error: resent.error,
      warnings: [...first.warnings, ...resent.warnings],
      archived: [...first.archived, ...resent.archived],
    },
  };
};

export const callWithWait = async (command: Command, ctx: WaitContext): Promise<Answer> => {
  const answer = await send(command, ctx);
  const family = command.kind;
  const outcome = classify(answer, family, ctx.deps.gateMs);
  if (outcome.kind !== 'wait' || !canWait(ctx.state, outcome.retryAfterMs)) {
    return answer;
  }
  const { state } = ctx;
  state.refusalsWaited = 1;
  await ctx.deps.delay(outcome.retryAfterMs, ctx.signal);
  if (outcome.partial === null || command.kind === 'search') {
    return send(command, ctx);
  }
  const rest = await send({ ...command, ids: outcome.partial.unasked }, ctx);
  return joinResend(command.ids, outcome.partial, rest);
};
