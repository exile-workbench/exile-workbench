// The close stack (S7 R2, R8): what the start opened, closed in reverse order, each closer awaited at most its own bound.
import type { Clock } from '../adapters/clock.ts';

/** S7 R8 (amended 10.12.2026): a closer's bound when it names none, each module's stop among them. */
export const CLOSER_BOUND_MS = 10_000;
/** S7 R8 (amended 10.12.2026): the one budget every closer above the stores shares. */
const STOP_BUDGET_MS = 20_000;

export type Closer = {
  readonly what: string;
  readonly close: () => Promise<void>;
  /** How long the stop waits for this closer before the next one starts; absent = CLOSER_BOUND_MS. */
  readonly boundMs?: number;
  /** A store's close: waited for its own bound only, outside the budget the closers above the stores share. */
  readonly outsideBudget?: true;
};

type Sleep = Clock['sleep'];

const boundOf = (closer: Closer): number => closer.boundMs ?? CLOSER_BOUND_MS;

// The shared budget's one timer, armed by the first closer that shares it, cancelled when the close ends.
const createBudget = (sleep: Sleep) => {
  const stop = new AbortController();
  let spent: Promise<'budget' | 'cancelled'> | null = null;
  return {
    spent: async (): Promise<'budget' | 'cancelled'> => {
      spent ??= sleep(STOP_BUDGET_MS, stop.signal).then(
        () => 'budget' as const,
        () => 'cancelled' as const,
      );
      return spent;
    },
    cancel: (): void => {
      stop.abort();
    },
  };
};

type Budget = ReturnType<typeof createBudget>;

const sumOfBounds = (list: readonly Closer[]): number =>
  list.reduce((total, closer) => total + boundOf(closer), 0);

// Each store's own bound plus the shared budget, or less when the closers above the stores need less.
const wholeBoundMs = (closers: readonly Closer[]): number =>
  sumOfBounds(closers.filter((closer) => closer.outsideBudget === true)) +
  Math.min(STOP_BUDGET_MS, sumOfBounds(closers.filter((closer) => closer.outsideBudget !== true)));

/**
 * Closes what was opened, in reverse order, including a closer pushed while the close runs. A closer that throws or
 * passes its bound, or the shared budget, is reported and the next one starts; one past its bound stays in `open()`
 * until it settles. A second `closeAll` joins the one running.
 */
export const createCloseStack = (report: (what: string, error: unknown) => void, sleep: Sleep) => {
  const closers: Closer[] = [];
  const open = new Set<Closer>();
  let closing: Promise<boolean> | null = null;
  // True when the closer resolved within its bound, false when it threw or its bound or the budget was spent first.
  const bounded = async (closer: Closer, budget: Budget): Promise<boolean> => {
    const timer = new AbortController();
    open.add(closer);
    const settled = (async () => closer.close())()
      .then(
        () => true,
        (error: unknown) => {
          report(closer.what, error);
          return false;
        },
      )
      .then((clean) => {
        open.delete(closer);
        timer.abort();
        return clean;
      });
    // The bound's timer is cancelled once the closer settles, so a clean stop leaves none armed.
    const spent = sleep(boundOf(closer), timer.signal).then(
      () => 'overran' as const,
      () => 'cancelled' as const,
    );
    const first = await Promise.race(
      closer.outsideBudget === true ? [settled, spent] : [settled, spent, budget.spent()],
    );
    if (first === 'overran' || first === 'budget') {
      const within =
        first === 'budget'
          ? `the ${String(STOP_BUDGET_MS)} ms stop budget`
          : `${String(boundOf(closer))} ms`;
      report(closer.what, new Error(`did not close within ${within}`));
      return false;
    }
    return first === true;
  };
  const run = async (): Promise<boolean> => {
    const budget = createBudget(sleep);
    let clean = true;
    for (let closer = closers.pop(); closer !== undefined; closer = closers.pop()) {
      clean = (await bounded(closer, budget)) && clean;
    }
    budget.cancel();
    return clean;
  };
  return {
    push: (closer: Closer): void => {
      closers.push(closer);
    },
    // Calls are chained: a later call waits for the running close, then closes whatever was pushed after it ended.
    closeAll: async (): Promise<boolean> => {
      const before = closing ?? Promise.resolve(true);
      closing = before.then(async (clean) => (closers.length > 0 ? (await run()) && clean : clean));
      return closing;
    },
    /** The closers that started and have not settled: one past its bound stays here. */
    open: (): readonly string[] => [...open].map((closer) => closer.what),
    /** The whole close's bound: each store's own bound plus the shared budget, or less when the closers above need less. */
    boundMs: (): number => wholeBoundMs(closers),
  };
};
