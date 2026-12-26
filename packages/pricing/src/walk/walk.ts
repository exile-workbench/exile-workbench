// The walk (spec "Shape of the pipeline", R1, R11, R15, R18): one pure generator that composes the phases in order.
// Ladder: preflight, rung 0, the dial, the strict anchor after the dial, the thin schedule, the drop loop (quorum,
// relaxations, floor), the tail. Exact: preflight and `exactWalk`. Both end in `finish` and `assembleRun`. No phase
// logic lives here: this file only threads the held rung between the phases and turns a call error into a refusal.
import type { PriceRun, Result } from '@exile-workbench/contracts';
import type { SummaryContext } from '../band/summarise.ts';
import { assembleRun } from '../run/assemble.ts';
import { noiseBatch } from '../liquidity/noise-batch.ts';
import { classify } from '../run/classify.ts';
import type {
  Answer,
  CallError,
  Command,
  PricingDeps,
  PricingInput,
  PricingRefusal,
  RunContext,
} from '../types.ts';
import { maybeTakeAnchor, type HeldRung } from './anchor-take.ts';
import { searchStep, totalOf, type SearchRequest } from './commands.ts';
import { dialPhase } from './dial.ts';
import { dropLoop } from './drop-loop.ts';
import { exactWalk } from './exact.ts';
import { heldOf, type FloorRung } from './floor-sweep.ts';
import { finish } from './finish.ts';
import { preflight } from './preflight.ts';
import { errorTextOf, refuse, refusalKindOf, type RefusalCause } from './refusal.ts';
import type { RunState } from './state.ts';
import { tail, type Finished } from './tail.ts';
import { thinSchedule } from './thin-schedule.ts';

/**
 * The run context plus what the driver (Task 25) owns: the `runId` it drew once from `ctx.rng` (R47), the run's
 * state it built with `newRunState` (its wait and spend live there) and S2's gate for a 429's retry (R45).
 */
type WalkContext = RunContext & {
  readonly runId: string;
  readonly state: RunState;
  readonly gateMs: PricingDeps['gateMs'];
};

type Walked = Result<Exclude<Finished, { kind: 'fetch-failed' }>, PricingRefusal>;

const summaryOf = (ctx: WalkContext): SummaryContext => ({
  nowMs: ctx.nowMs,
  rates: ctx.rates,
  ownAccounts: ctx.ownAccounts,
});

/** The cause an unwaited refusal, a 429, a stop or a failed call ends the run on (spec "Refusal mapping"). */
const causeOf = (outcome: ReturnType<typeof classify>): RefusalCause => {
  switch (outcome.kind) {
    case 'ok': {
      throw new Error('an ok answer ended the walk');
    }
    case 'wait': {
      return 'refusal-not-waited';
    }
    case 'rate-limited': {
      return 'ggg-429';
    }
    case 'session-refused': {
      return 'session';
    }
    case 'stopping': {
      return outcome.error.kind === 'refused' ? 'refused-stopped' : 'aborted';
    }
    case 'trade-error': {
      return 'other-trade-error';
    }
    case 'upstream': {
      return 'other-upstream';
    }
    case 'failed-fetch': {
      // R40: a failed final fetch is `trade-error` on a TradeError, else `upstream`.
      return outcome.outcome.error?.kind === 'trade-error' ? 'other-trade-error' : 'other-upstream';
    }
  }
};

/** R40, R44, R45: the refusal a failed call ends the run on, with the spend and the tape. */
const refusalOf = (
  answer: Answer,
  family: 'search' | 'fetch',
  ctx: WalkContext,
): PricingRefusal => {
  const outcome = classify(answer, family, ctx.gateMs);
  let error: CallError | null = null;
  if (!answer.ok) {
    error = answer.error;
  } else if ('complete' in answer.value) {
    error = answer.value.error;
  }
  const retryAfterMs =
    outcome.kind === 'wait' || outcome.kind === 'rate-limited' ? outcome.retryAfterMs : null;
  return refuse(
    { kind: refusalKindOf(causeOf(outcome)), error: errorTextOf(error), retryAfterMs },
    ctx.state,
  );
};

/** The rung `state.active` was last searched as, read from the run's answer cache; null when it bought none. */
const lastRung = (state: RunState, input: PricingInput): FloorRung | null => {
  const built = state.buildRung(input, state.active);
  const answered = built.ok ? state.answered.get(built.value.text) : undefined;
  if (!built.ok || answered === undefined) {
    return null;
  }
  return {
    after: 'dial',
    request: built.value,
    queryId: answered.answer.id ?? null,
    ids: answered.answer.result,
    total: totalOf(answered),
    stepIndex: state.steps.length - 1,
  };
};

const withId = (rung: FloorRung | null): HeldRung | null =>
  rung === null || rung.queryId === null ? null : heldOf(rung);

/** Rung 0, the dial and the anchor after it, the thin schedule: the rung the drop loop starts from. */
function* opening(
  input: PricingInput,
  ctx: WalkContext,
  rung0: SearchRequest,
): Generator<Command, Result<FloorRung | null, PricingRefusal>, Answer> {
  const { state } = ctx;
  const label = { kind: 'rung0', dropped: null, softened: null, factor: null } as const;
  const answer = yield* searchStep(state, rung0, label);
  if (answer === 'over-budget') {
    throw new Error('rung 0 ran past the search budget');
  }
  if (!answer.ok) {
    return { ok: false, error: refusalOf(answer, 'search', ctx) };
  }
  if (!('answer' in answer.value)) {
    throw new Error('a search was answered with a fetch outcome');
  }
  // A null total (trade2 did not say) stops the dial and the thin schedule (Task 12).
  const total = answer.value.answer.total;
  const dialled = yield* dialPhase(state, input, { total });
  if (!dialled.ok) {
    return { ok: false, error: refusalOf(dialled, 'search', ctx) };
  }
  // R15: the anchor is frozen after the dial, on rung 0 or the dial's last rung.
  const afterDial = withId(lastRung(state, input));
  if (afterDial !== null && (yield* maybeTakeAnchor(state, afterDial)) === 'fetch-failed') {
    state.fetchFailures += 1;
  }
  const thin = yield* thinSchedule(state, input, { total: dialled.value });
  if (!thin.ok) {
    return { ok: false, error: refusalOf(thin, 'search', ctx) };
  }
  return { ok: true, value: lastRung(state, input) };
}

/** The ladder: the opening, the drop loop over its rung, the tail over the rung the loop ends on. */
function* ladder(
  input: PricingInput,
  ctx: WalkContext,
  rung0: SearchRequest,
): Generator<Command, Result<Finished, PricingRefusal>, Answer> {
  const { state } = ctx;
  const opened = yield* opening(input, ctx, rung0);
  if (!opened.ok) {
    return opened;
  }
  // R18: the loop starts from the opening rung even when its 0-total answer named no query id (S1 R6).
  let held = withId(opened.value);
  if (opened.value !== null) {
    // S13 R25: the noise batch sits between the opening and the drop loop.
    const batch = yield* noiseBatch(state, input, { ...summaryOf(ctx), held: opened.value });
    if (batch.kind === 'error') {
      return { ok: false, error: refusalOf({ ok: false, error: batch.error }, 'search', ctx) };
    }
    state.fetchFailures += batch.fetchFailures;
    const looped = yield* dropLoop(state, input, { ...summaryOf(ctx), held: batch.rung });
    state.fetchFailures += looped.fetchFailures;
    if (looped.kind === 'error') {
      return { ok: false, error: refusalOf({ ok: false, error: looped.error }, 'search', ctx) };
    }
    held = withId(looped.rung);
  }
  return { ok: true, value: yield* tail(state, { ...summaryOf(ctx), held }) };
}

/** The exact path's `Finished`, its call error as the run's refusal. */
function* exact(
  input: PricingInput,
  ctx: WalkContext,
): Generator<Command, Result<Finished, PricingRefusal>, Answer> {
  const walked = yield* exactWalk(input, { ...summaryOf(ctx), state: ctx.state });
  if (!walked.ok) {
    return { ok: false, error: refusalOf({ ok: false, error: walked.error }, 'search', ctx) };
  }
  return walked;
}

/** A failed final fetch ends the run (R40); every other end is a `Finished` that prices. */
const settled = (finished: Result<Finished, PricingRefusal>, ctx: WalkContext): Walked => {
  if (!finished.ok) {
    return finished;
  }
  const value = finished.value;
  if (value.kind === 'fetch-failed') {
    return { ok: false, error: refusalOf(value.answer, 'fetch', ctx) };
  }
  return { ok: true, value };
};

export function* priceWalk(
  input: PricingInput,
  ctx: WalkContext,
): Generator<Command, Result<PriceRun, PricingRefusal>, Answer> {
  if (input.mode === 'exchange') {
    throw new Error('the driver routes mode exchange to priceExchangeRun before the walk');
  }
  const rung0 = preflight(input, ctx, ctx.state.policy);
  if (!rung0.ok) {
    return rung0;
  }
  const finished =
    input.mode === 'exact' ? yield* exact(input, ctx) : yield* ladder(input, ctx, rung0.value);
  const walked = settled(finished, ctx);
  if (!walked.ok) {
    return walked;
  }
  const done = finish(walked.value, ctx.state, summaryOf(ctx));
  const run = assembleRun(done, {
    state: ctx.state,
    input,
    ctx: {
      rates: ctx.rates,
      held: walked.value.rung,
      ...(ctx.liquidity === undefined ? {} : { liquidity: ctx.liquidity }),
      ...(ctx.liquidityError === undefined ? {} : { liquidityError: ctx.liquidityError }),
    },
    runId: ctx.runId,
  });
  return { ok: true, value: run };
}
