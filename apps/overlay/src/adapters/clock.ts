// The one clock and rng adapter of the overlay main: wall and monotonic time read, timers set and randomness drawn here only, tests pass fakes in its place.

export type Clock = {
  readonly nowMs: () => number;
  readonly monoMs: () => number;
  /** Resolves after `ms`. */
  readonly wait: (ms: number) => Promise<void>;
  /** Runs `tick` every `ms` until the returned stop is called. */
  readonly every: (ms: number, tick: () => void) => () => void;
  /** Runs `run` once after `ms` unless the returned cancel is called first (S21 R16's reconnect). */
  readonly after: (ms: number, run: () => void) => () => void;
  /** A number in [0, 1): the bus reconnect's jitter (S21 R16). */
  readonly random: () => number;
};

export const createClock = (): Clock => ({
  nowMs: () => Date.now(),
  monoMs: () => performance.now(),
  wait: async (ms) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    }),
  every: (ms, tick) => {
    const timer = setInterval(tick, ms);
    return () => {
      clearInterval(timer);
    };
  },
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => {
      clearTimeout(timer);
    };
  },
  random: () => Math.random(),
});
