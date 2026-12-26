// Single-flight (S6 R23, R23a, X22): one promise per key in flight, every caller of the key joins it with its hang-up,
// the entry leaves when it settles or when its last waiter hangs up, which cancels the flight (D-172a).

/** What a caller that hung up gets: it waits no longer, the flight it left settles on its own. */
export const LEFT = Symbol('left');

export type SingleFlight<T> = {
  /**
   * Joins the key's promise in flight, or starts one with `start`, whose `cancel` aborts once the last caller has hung
   * up before it settled. A caller gone already starts nothing.
   */
  readonly run: (
    key: string,
    gone: AbortSignal,
    start: (cancel: AbortSignal) => Promise<T>,
  ) => Promise<T | typeof LEFT>;
};

type Entry<T> = {
  readonly flight: Promise<T>;
  readonly join: () => void;
  /** D-172a: the last waiter gone before the flight settled cancels it and drops the entry. */
  readonly leave: () => void;
};

/** One flight and its waiters; `drop` takes the entry out of the map when it settles or its last waiter left. */
const openEntry = <T>(
  start: (cancel: AbortSignal) => Promise<T>,
  drop: (entry: Entry<T>) => void,
): Entry<T> => {
  const cancel = new AbortController();
  const state = { waiters: 0, settled: false };
  const entry: Entry<T> = {
    flight: start(cancel.signal),
    join: () => {
      state.waiters += 1;
    },
    leave: () => {
      state.waiters -= 1;
      if (state.waiters > 0 || state.settled) {
        return;
      }
      // A later ask of the key starts a fresh run, never this cancelled one.
      drop(entry);
      cancel.abort(new Error('client-gone'));
    },
  };
  // A failed run settles the entry too: the next ask starts fresh (S6 data table).
  void entry.flight
    .finally(() => {
      state.settled = true;
      drop(entry);
    })
    .catch(() => undefined);
  return entry;
};

export const createSingleFlight = <T>(): SingleFlight<T> => {
  const inFlight = new Map<string, Entry<T>>();
  const drop = (key: string, entry: Entry<T>): void => {
    if (inFlight.get(key) === entry) {
      inFlight.delete(key);
    }
  };
  const open = (key: string, start: (cancel: AbortSignal) => Promise<T>): Entry<T> => {
    const entry = openEntry(start, (self) => {
      drop(key, self);
    });
    inFlight.set(key, entry);
    return entry;
  };
  return {
    run: async (key, gone, start) => {
      if (gone.aborted) {
        return LEFT;
      }
      const entry = inFlight.get(key) ?? open(key, start);
      entry.join();
      return new Promise<T | typeof LEFT>((resolve, reject) => {
        const onGone = (): void => {
          entry.leave();
          resolve(LEFT);
        };
        gone.addEventListener('abort', onGone, { once: true });
        entry.flight.then(
          (value) => {
            gone.removeEventListener('abort', onGone);
            resolve(value);
          },
          (error: unknown) => {
            gone.removeEventListener('abort', onGone);
            reject(
              error instanceof Error ? error : new Error('the flight failed', { cause: error }),
            );
          },
        );
      });
    },
  };
};
