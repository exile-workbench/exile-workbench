// The monotonic clock port of every job wait: its own file, so the job engine and the child runner share it without a cycle.

export type Cancel = () => void;

/** `MonotonicClock` (`packages/trade/src/bank/types.ts`), declared here: workers imports contracts only. */
export type MonotonicClock = {
  readonly now: () => number;
  readonly setTimer: (ms: number, fn: () => void) => Cancel;
};
