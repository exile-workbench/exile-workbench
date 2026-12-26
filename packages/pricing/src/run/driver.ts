// The driver (spec "Shape of the pipeline", R1, R40, R43-R47): the one async function. It routes an exchange
// item to `priceExchangeRun`, draws the run id once from `ctx.rng`, runs the walk's commands through `deps`
// with the run's one waited refusal, hands every fetched page and tape row out as it happens, and turns every
// throw or rejection into the refusal `upstream` (`stopping` once the signal aborted) with the spend so far.
import type { PriceRun, Result } from '@exile-workbench/contracts';
import type {
  Answer,
  CallError,
  Command,
  PricingDeps,
  PricingInput,
  PricingRefusal,
  RunContext,
  Trade2FetchOutcome,
} from '../types.ts';
import { budgetNow } from '../walk/budget.ts';
import { takeMerged } from '../walk/currency-sweep.ts';
import { errorTextOf, refuse, refusalKindOf } from '../walk/refusal.ts';
import { newRunState, type RunState } from '../walk/state.ts';
import { priceWalk } from '../walk/walk.ts';
import { aheadOf } from './ahead.ts';
import { classify } from './classify.ts';
import { priceExchangeRun } from './exchange.ts';
import { callWithWait } from './refusal-wait.ts';

type Ran = Result<PriceRun, PricingRefusal>;

type Family = Command['kind'];

/** Hands each tape row to `onStep` once: a row when the walk records the next one (its total and verdict set), the rest at the end. */
const tapeOut = (state: RunState, onStep: PricingDeps['onStep']) => {
  const sent = { rows: 0 };
  const upTo = (end: number): void => {
    for (; sent.rows < end; sent.rows += 1) {
      const step = state.steps[sent.rows];
      if (step !== undefined) {
        onStep({ ...step });
      }
    }
  };
  return {
    settled: (): void => {
      upTo(state.steps.length - 1);
    },
    all: (): void => {
      upTo(state.steps.length);
    },
  };
};

const errorOf = (answer: Answer): CallError | null => {
  if (!answer.ok) {
    return answer.error;
  }
  return 'complete' in answer.value ? answer.value.error : null;
};

/** The spend and tape a refusal copies; `unpaid` names a counted call that was never sent (R44). */
const tapeOf = (state: RunState, unpaid: Family | null): Pick<RunState, 'spend' | 'steps'> => ({
  spend: {
    searches: state.spend.searches - (unpaid === 'search' ? 1 : 0),
    fetches: state.spend.fetches - (unpaid === 'fetch' ? 1 : 0),
  },
  steps: state.steps,
});

const failure = (error: PricingRefusal): Ran => ({ ok: false, error });

/** The spec's mapping rows for the answers the driver ends a run on. */
const CAUSE_OF_END = {
  'rate-limited': 'ggg-429',
  wait: 'refusal-not-waited',
  stopping: 'aborted',
} as const;

/**
 * R40, R44, R45, R46: the answers that end the run whatever phase asked (a 429, a refusal the run did not wait,
 * a stop), else null and the walk reads the answer itself (a failed anchor, quorum or subset fetch goes on).
 */
const endOf = (
  command: Command,
  answer: Answer,
  ctx: { readonly state: RunState; readonly gateMs: PricingDeps['gateMs'] },
): PricingRefusal | null => {
  const outcome = classify(answer, command.kind, ctx.gateMs);
  // R48: a currency sweep the bank refused leaves the page priced as it was; its 429 or stop ends the run.
  if (outcome.kind === 'wait' && command.sweep === true) {
    return null;
  }
  if (outcome.kind !== 'rate-limited' && outcome.kind !== 'wait' && outcome.kind !== 'stopping') {
    return null;
  }
  // R44: a whole call the bank refused or a transport that was not ready took was never sent, so it is not spend.
  const unpaid = outcome.kind === 'wait' && !answer.ok ? command.kind : null;
  return refuse(
    {
      kind: refusalKindOf(CAUSE_OF_END[outcome.kind]),
      error: errorTextOf(errorOf(answer)),
      retryAfterMs: outcome.kind === 'stopping' ? null : outcome.retryAfterMs,
    },
    tapeOf(ctx.state, unpaid),
  );
};

const messageOf = (thrown: unknown): string =>
  thrown instanceof Error ? thrown.message : String(thrown);

/** R43, R46: a throw or a rejection, `stopping` once the signal aborted, else `upstream`. */
const thrownRefusal = (
  thrown: unknown,
  ctx: { readonly tape: Pick<RunState, 'spend' | 'steps'>; readonly signal: AbortSignal },
): PricingRefusal =>
  refuse(
    {
      kind: refusalKindOf(ctx.signal.aborted ? 'aborted' : 'other-upstream'),
      error: `the run failed: ${messageOf(thrown)}`,
      retryAfterMs: null,
    },
    ctx.tape,
  );

/**
 * R40, R48: the page `onPage` is told, null for a sweep's own and for one with a part missing, which can hold the
 * dearer half alone and would show that as the provisional price.
 */
const wholePage = (command: Command, answer: Answer): Trade2FetchOutcome['listings'] | null =>
  command.sweep !== true && answer.ok && 'complete' in answer.value && answer.value.complete
    ? answer.value.listings
    : null;

/** The call in flight and the searches asked; `waiting` is the wait of R44, whose refused call is out of the spend on a stop. */
type CallNow = { family: Family; waiting: boolean; searches: number };

/** `deps` with the run's searches through `search` (R49) and the wait of R44 told to `wait`. */
const waitingDeps = (
  deps: PricingDeps,
  search: PricingDeps['search'],
  wait: { readonly begins: () => void; readonly ends: () => void },
): PricingDeps => ({
  ...deps,
  search,
  delay: async (ms, signal) => {
    wait.begins();
    await deps.delay(ms, signal);
    if (signal.aborted) {
      throw new Error('the run was stopped during the refusal wait');
    }
    wait.ends();
  },
});

/** The ladder and exact routes: the walk's commands through `deps`, one at a time but for the guess of R49. */
const walkRun = async (
  input: PricingInput,
  ctx: RunContext,
  run: { readonly deps: PricingDeps; readonly state: RunState },
): Promise<Ran> => {
  const { deps, state } = run;
  const tape = tapeOut(state, deps.onStep);
  const call: CallNow = { family: 'search', waiting: false, searches: 0 };
  const runId = ctx.rng();
  const ahead = aheadOf({ input, ctx: { ...ctx, runId }, deps, state });
  const waitDeps = waitingDeps(deps, ahead.search, {
    begins: () => {
      call.waiting = true;
    },
    ends: () => {
      call.waiting = false;
    },
  });
  try {
    const walk = priceWalk(input, { ...ctx, runId, state, gateMs: deps.gateMs });
    let step = walk.next();
    while (step.done !== true) {
      tape.settled();
      const command = step.value;
      call.family = command.kind;
      call.searches += command.kind === 'search' ? 1 : 0;
      deps.onCall?.({
        family: command.kind,
        searchN: call.searches,
        budget: budgetNow(state) + state.sweep.searches,
      });
      const answering = callWithWait(command, { deps: waitDeps, state, signal: deps.signal });
      ahead.sent(command);
      const answer = await answering;
      const page = wholePage(command, answer);
      if (page !== null) {
        deps.onPage(page);
      }
      const end = endOf(command, answer, { state, gateMs: deps.gateMs });
      if (end !== null) {
        tape.all();
        return await ahead.settle(failure(end));
      }
      ahead.answered(answer);
      step = walk.next(answer);
      const swept = takeMerged(state.sweep);
      if (swept !== null) {
        // R48: a sweep's own page holds one currency and prices no item alone.
        deps.onPage(swept);
      }
    }
    tape.all();
    return await ahead.settle(step.value);
  } catch (error: unknown) {
    tape.all();
    const unpaid = call.waiting ? call.family : null;
    return ahead.settle(
      failure(thrownRefusal(error, { tape: tapeOf(state, unpaid), signal: deps.signal })),
    );
  }
};

export const runPricing = async (
  input: PricingInput,
  ctx: RunContext,
  deps: PricingDeps,
): Promise<Ran> => {
  const state = newRunState(input, ctx);
  try {
    if (input.mode === 'exchange') {
      // Task 23 draws the run id itself: no second draw here (R47).
      return priceExchangeRun(input, ctx, deps);
    }
    return await walkRun(input, ctx, { deps, state });
  } catch (error: unknown) {
    return failure(thrownRefusal(error, { tape: tapeOf(state, null), signal: deps.signal }));
  }
};
