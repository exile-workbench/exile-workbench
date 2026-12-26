// S34 R9: the searches and fetches the doors sent over a rolling window, pruned on every add and read, at most `max` instants kept.
export type HourCounter = {
  readonly add: () => void;
  readonly count: () => number;
};

export type HourCounterOptions = {
  readonly windowMs: number;
  readonly max: number;
  /** Monotonic ms (the failure matrix: the counters follow the monotonic clock). */
  readonly now: () => number;
};

export const createHourCounter = ({ windowMs, max, now }: HourCounterOptions): HourCounter => {
  const instants: number[] = [];
  // An instant a whole window old has left it: "within the hour" is strictly younger than windowMs.
  const prune = (at: number): void => {
    while (instants.length > 0 && (instants[0] ?? at) <= at - windowMs) {
      instants.shift();
    }
  };
  return {
    add: () => {
      const at = now();
      prune(at);
      instants.push(at);
      while (instants.length > max) {
        instants.shift();
      }
    },
    count: () => {
      prune(now());
      return instants.length;
    },
  };
};
