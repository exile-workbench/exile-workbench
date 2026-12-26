// Paid-run progress (S21 R13, R15): one snapshot per flight, changed by the run's onCall, the bank's two hooks and each
// fetched page's provisional, published as one `price.progress` frame per waiting ask id at each change; a joiner gets
// the snapshot at once, a flight settled or cancelled and an ask that left get nothing. Every callback and the publish
// catch a throw, logged once per flight as `price.progress-failed`: progress never fails, stops or changes the run.
import type { PriceProgress, ProvisionalShown } from '@exile-workbench/contracts';
import { provisionalOf, type PricingDeps, type ProvisionalContext } from '@exile-workbench/pricing';
import type { LEFT, SingleFlight } from './single-flight.ts';

type Snapshot = Omit<PriceProgress, 'ask'>;
type Family = 'search' | 'fetch';

/** The bank's admission hooks (S2 R12) for the calls of one family. */
export type ProgressHooks = {
  readonly onAdmitted: (waitMs: number) => void;
  readonly onGranted: () => void;
};

export type FlightProgress = {
  /** S4's onCall (R10): the phase and `search n of budget`, the wait cleared. */
  readonly onCall: NonNullable<PricingDeps['onCall']>;
  readonly hooksFor: (family: Family) => ProgressHooks;
  /** A fetched page: its provisional, computed inside the guard, replaces the shown one when non-null. */
  readonly onPage: (provisional: () => ProvisionalShown | null) => void;
};

/** One ask before it joins or starts its flight: it listens from now until it leaves or its hang-up aborts. */
export type EnteredFlight = {
  /** The flight's start only: this progress is the key's while `run` runs, until it settles or `cancel` aborts. */
  readonly own: <T>(
    cancel: AbortSignal,
    run: (progress: FlightProgress) => Promise<T>,
  ) => Promise<T>;
  readonly leave: () => void;
};

/** An ask as the board reads it; ignored marks a partial ask, its flight's frames partial. */
type Asker = {
  readonly askId?: string;
  readonly gone: AbortSignal;
  readonly ignored?: readonly string[];
};

export type ProgressBoard = {
  readonly enter: (key: string, ask: Asker) => EnteredFlight;
  /** The key's single-flight run with the ask listening to its progress from before it joins until it is answered or left. */
  readonly fly: <T>(
    at: { readonly flights: SingleFlight<T>; readonly key: string; readonly ask: Asker },
    start: (cancel: AbortSignal, progress: FlightProgress) => Promise<T>,
  ) => Promise<T | typeof LEFT>;
};

export type ProgressDeps = {
  /** One telemetry frame (`ctx.bus.telemetry`, which throws on a bad kind, a non-finite number or a frame too big). */
  readonly publish: (data: PriceProgress) => void;
  readonly warn: (fields: object, msg: string) => void;
};

/** No bus: progress is drawn and never published. */
export const silentProgress = (): ProgressDeps => ({
  publish: () => undefined,
  warn: () => undefined,
});

const nothing = (): void => undefined;

type Publisher = {
  /** Applies a change to the snapshot (`first` when none yet); one equal to the last published publishes nothing. */
  readonly change: (next: (shown: Snapshot) => Snapshot, first?: Snapshot) => void;
  readonly listen: (askId: string) => () => void;
  readonly close: () => void;
};

const publisherOf = (deps: ProgressDeps): Publisher => {
  const asks = new Set<string>();
  const state: { shown: Snapshot | null; text: string; closed: boolean; failed: boolean } = {
    shown: null,
    text: '',
    closed: false,
    failed: false,
  };
  const guard = (body: () => void): void => {
    try {
      body();
    } catch (error) {
      if (!state.failed) {
        state.failed = true;
        deps.warn({ err: error }, 'price.progress-failed');
      }
    }
  };
  const send = (ask: string, shown: Snapshot): void => {
    guard(() => {
      deps.publish({ ask, ...shown });
    });
  };
  return {
    change: (next, first) => {
      guard(() => {
        const base = state.shown ?? first;
        if (state.closed || base === undefined) {
          return;
        }
        const shown = next(base);
        const text = JSON.stringify(shown);
        if (state.shown !== null && text === state.text) {
          return;
        }
        state.shown = shown;
        state.text = text;
        for (const ask of [...asks]) {
          send(ask, shown);
        }
      });
    },
    listen: (askId) => {
      if (state.closed) {
        return nothing;
      }
      asks.add(askId);
      if (state.shown !== null) {
        send(askId, state.shown);
      }
      return () => {
        asks.delete(askId);
      };
    },
    close: () => {
      state.closed = true;
      asks.clear();
    },
  };
};

type Flight = FlightProgress & Pick<Publisher, 'listen' | 'close'>;

/** `nowMs` dates the bank's waits, so a wait shown late shows what is left of it. */
const openFlight = (deps: ProgressDeps, ask: Asker, nowMs: () => number): Flight => {
  const { change, listen, close } = publisherOf(deps);
  // A partial ask's hash is its own: every caller of this flight is partial, from its first frame.
  const mark = ask.ignored === undefined ? {} : ({ partial: true } as const);
  // Until when each family's last admitted request waits: a search asked ahead (S4 R49) waits beside the page of the
  // phase, so each keeps its own and the frame holds the phase's.
  const until: Record<Family, number> = { search: 0, fetch: 0 };
  const now: { family: Family } = { family: 'search' };
  const waitNow = (): Snapshot['wait'] => {
    const ms = Math.ceil(until[now.family] - nowMs());
    return ms > 0 ? { family: now.family, ms } : null;
  };
  return {
    onCall: ({ family, searchN, budget }) => {
      now.family = family;
      const at = {
        phase: family === 'search' ? 'searching' : 'fetching',
        search: { n: searchN, of: budget },
        wait: waitNow(),
      } as const;
      change((shown) => ({ ...shown, ...at }), { ...at, provisional: null, ...mark });
    },
    hooksFor: (family) => ({
      onAdmitted: (waitMs) => {
        change((shown) => {
          until[family] = waitMs > 0 ? nowMs() + waitMs : 0;
          return family === now.family ? { ...shown, wait: waitNow() } : shown;
        });
      },
      onGranted: () => {
        change((shown) => {
          until[family] = 0;
          return family === now.family ? { ...shown, wait: null } : shown;
        });
      },
    }),
    onPage: (provisional) => {
      change((shown) => {
        const next = provisional();
        return next === null ? shown : { ...shown, provisional: next };
      });
    },
    listen,
    close,
  };
};

/** The flights' progress by single-flight key, beside `createPaidAsk`'s flights. */
export const createProgressBoard = (deps: ProgressDeps, nowMs: () => number): ProgressBoard => {
  const flights = new Map<string, Flight>();
  const enter = (key: string, ask: Asker): EnteredFlight => {
    // A progress in the map is a flight running and not cancelled: the single-flight joins that same flight.
    const flight = flights.get(key) ?? openFlight(deps, ask, nowMs);
    const unlisten = ask.askId === undefined ? nothing : flight.listen(ask.askId);
    ask.gone.addEventListener('abort', unlisten, { once: true });
    return {
      own: async (cancel, run) => {
        flights.set(key, flight);
        const done = (): void => {
          flight.close();
          if (flights.get(key) === flight) {
            flights.delete(key);
          }
        };
        cancel.addEventListener('abort', done, { once: true });
        try {
          return await run(flight);
        } finally {
          done();
        }
      },
      leave: () => {
        unlisten();
        ask.gone.removeEventListener('abort', unlisten);
      },
    };
  };
  return {
    enter,
    fly: async ({ flights: single, key, ask }, start) => {
      const entered = enter(key, ask);
      try {
        return await single.run(key, ask.gone, async (cancel) =>
          entered.own(cancel, async (progress) => start(cancel, progress)),
        );
      } finally {
        entered.leave();
      }
    },
  };
};

/** S4's two progress callbacks (R10, R13): onCall as is, each fetched page's provisional by S4's own rule (R11). */
export const runProgressOf = (
  progress: FlightProgress,
  page: () => ProvisionalContext,
): Pick<PricingDeps, 'onCall' | 'onPage'> => ({
  onCall: progress.onCall,
  onPage: (listings) => {
    progress.onPage(() => provisionalOf(listings, page()));
  },
});
