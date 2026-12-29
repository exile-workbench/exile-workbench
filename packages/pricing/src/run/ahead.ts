// The search asked ahead: while an anchor or a quorum page loads, the search the walk most likely asks next is
// sent beside it. The walk is a pure generator, so its next command is read by replaying it over the run's answers with a
// page of one unpriced stranger in the place of the one still loading. The walk itself never knows: it asks its search
// and is handed the answer already on its way. A guess it does not ask is withdrawn, and counted when it was sent.
import type { PriceRun, Result } from '@exile-workbench/contracts';
import type {
  Answer,
  Command,
  PricingDeps,
  PricingInput,
  PricingRefusal,
  RunContext,
} from '../types.ts';
import { newRunState, type RunState } from '../walk/state.ts';
import { priceWalk } from '../walk/walk.ts';
import { classify } from './classify.ts';

type Ran = Result<PriceRun, PricingRefusal>;
type Fetch = Extract<Command, { kind: 'fetch' }>;
type SearchAnswer = Awaited<ReturnType<PricingDeps['search']>>;

/** What every replay of one run shares with the run itself. */
type AheadRun = {
  readonly input: PricingInput;
  readonly ctx: RunContext & { readonly runId: string };
  readonly deps: Pick<PricingDeps, 'search' | 'delay' | 'gateMs' | 'signal'>;
  readonly state: Pick<RunState, 'steps' | 'policy' | 'active'>;
};

type Ahead = {
  /** Told each command as it is sent: a page the walk may go on from starts the guess. */
  readonly sent: (command: Command) => void;
  /** Told each answer the walk was given, in order. */
  readonly answered: (answer: Answer) => void;
  /** `deps.search`, a guessed text answered by its own request. */
  readonly search: PricingDeps['search'];
  /** The run's outcome, with a guess nobody asked withdrawn, or in its spend when it was sent. */
  readonly settle: (ran: Ran) => Promise<Ran>;
};

type Guess = {
  readonly text: string;
  readonly answer: Promise<SearchAnswer>;
  readonly withdraw: () => void;
};

/** The page the replay reads: one stranger with no price, so no quorum stands and the anchor has its stranger. */
const pageOf = (command: Fetch): Answer => ({
  ok: true,
  value: {
    listings: command.ids.slice(0, 1).map((id) => ({ id, listing: {}, item: {} })),
    missing: [],
    unasked: [],
    complete: true,
    error: null,
    warnings: [],
    archived: [],
  },
});

/** The text of the search the walk asks after `command` when its page settles nothing; null when it asks none. */
const replayed = (run: AheadRun, answers: readonly Answer[], command: Fetch): string | null => {
  const walk = priceWalk(run.input, {
    ...run.ctx,
    state: newRunState(run.input, run.ctx),
    gateMs: run.deps.gateMs,
  });
  let step = walk.next();
  for (const answer of [...answers, pageOf(command)]) {
    step = walk.next(answer);
  }
  return step.done !== true && step.value.kind === 'search' && step.value.sweep !== true
    ? step.value.text
    : null;
};

const threw = (cause: unknown): Result<never, Error> => ({
  ok: false,
  error: new Error('the replay threw', { cause }),
});

/** The guess, or the step that threw on the made-up page: no guess, never the run's failure. */
const nextSearch = (
  run: AheadRun,
  answers: readonly Answer[],
  command: Fetch,
): Result<string | null, Error> => {
  try {
    return { ok: true, value: replayed(run, answers, command) };
  } catch (error) {
    return threw(error);
  }
};

/**
 * A search the bank never let out, or withdrew: nothing was paid. On a stopped run a withdrawn one counts like every call
 * of the walk: the caller takes the withdrawn calls out itself.
 */
const neverSent = (answer: SearchAnswer, signal: AbortSignal): boolean => {
  const { kind } = classify(answer, 'search', () => 0);
  return kind === 'wait' || (kind === 'stopping' && !signal.aborted);
};

/** Whether the withdrawn guess had been sent: a request in flight has no answer yet and counts. */
const wasSent = async (guess: Guess, deps: AheadRun['deps']): Promise<boolean> =>
  Promise.race([
    guess.answer.then(
      (answer) => !neverSent(answer, deps.signal),
      () => true,
    ),
    deps.delay(0, new AbortController().signal).then(() => true),
  ]);

const withSearch = (ran: Ran): Ran => {
  const more = ({ spend }: Pick<PriceRun, 'spend'>): Pick<PriceRun, 'spend'> => ({
    spend: { ...spend, searches: spend.searches + 1 },
  });
  return ran.ok
    ? { ok: true, value: { ...ran.value, ...more(ran.value) } }
    : { ok: false, error: { ...ran.error, ...more(ran.error) } };
};

/** One command at a time. */
const noAhead = (deps: AheadRun['deps']): Ahead => ({
  sent: () => undefined,
  answered: () => undefined,
  search: deps.search,
  settle: async (ran) => Promise.resolve(ran),
});

const askGuess = (deps: AheadRun['deps'], text: string): Guess => {
  const own = new AbortController();
  const answer = deps.search(text, AbortSignal.any([deps.signal, own.signal]));
  // Read later or never: a rejection nobody awaits must not reach the process.
  answer.catch(() => undefined);
  return {
    text,
    answer,
    withdraw: () => {
      own.abort();
    },
  };
};

export const aheadOf = (run: AheadRun): Ahead => {
  const { deps } = run;
  if (run.ctx.asksAhead !== true || run.input.mode !== 'ladder') {
    return noAhead(deps);
  }
  const answers: Answer[] = [];
  const held: { guess: Guess | null; missed: Guess | null } = { guess: null, missed: null };
  const miss = (): void => {
    held.guess?.withdraw();
    held.missed = held.guess ?? held.missed;
    held.guess = null;
  };
  // The count oracle's page names the next drop: over the checks recorded by 23.12.2026 a guess there held once in four.
  // The first page of an item priced by its best subset mostly ends the run; after a subset's page the next search is certain.
  const isUnguessable = (): boolean => {
    const kind = run.state.steps.at(-1)?.kind;
    return (
      kind === 'oracle' ||
      (kind === 'rung0' && run.state.policy.pricesBySubset(run.input.item, run.state.active))
    );
  };
  const mayGuess = (command: Command): command is Fetch =>
    command.kind === 'fetch' &&
    command.sweep !== true &&
    held.guess === null &&
    held.missed === null &&
    !isUnguessable();
  return {
    sent: (command) => {
      // The walk went on with another command than the search guessed: it leaves the bank's queue at once.
      miss();
      if (mayGuess(command)) {
        const next = nextSearch(run, answers, command);
        held.guess = next.ok && next.value !== null ? askGuess(deps, next.value) : null;
      }
    },
    answered: (answer) => {
      answers.push(answer);
    },
    search: async (text, signal) => {
      const { guess } = held;
      // A stopped run asks the search itself, which answers the stop: never a page the guess brought before it.
      if (guess?.text === text && !signal.aborted) {
        held.guess = null;
        const answer = await guess.answer;
        // The bank refused the guess when the page went out. Asked now, the search may pass, and waits if not.
        return classify(answer, 'search', deps.gateMs).kind === 'wait'
          ? deps.search(text, signal)
          : answer;
      }
      // One wrong guess ends the guessing, so a run pays at most one search more than its walk asked.
      miss();
      return deps.search(text, signal);
    },
    settle: async (ran) => {
      miss();
      return held.missed !== null && (await wasSent(held.missed, deps)) ? withSearch(ran) : ran;
    },
  };
};
