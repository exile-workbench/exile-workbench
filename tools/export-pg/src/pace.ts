// Pacing and priority (S11 R23): every byte the tool moves waits its share of 8,388,608 bytes per second of monotonic time, and the process runs at low priority.
import { constants, setPriority as osSetPriority } from 'node:os';

/** The monotonic half of the store's clocks: the pacer reads no wall time. */
export type MonoClocks = {
  readonly monoMs: () => number;
  readonly setTimeout: (fn: () => void, ms: number) => () => void;
};

export type Pacer = { readonly take: (bytes: number) => Promise<void> };

const MS_PER_SECOND = 1000;

/**
 * A chunk is released once the bytes before it and its own have had their time at the rate, so no
 * second of monotonic time moves more than `bytesPerSecond` and an idle pause grants no burst.
 */
export const createPacer = (opts: {
  readonly clocks: MonoClocks;
  readonly bytesPerSecond: number;
}): Pacer => {
  const state = { freeAt: Number.NEGATIVE_INFINITY };
  return {
    take: async (bytes) => {
      const now = opts.clocks.monoMs();
      const due = Math.max(state.freeAt, now) + (bytes * MS_PER_SECOND) / opts.bytesPerSecond;
      state.freeAt = due;
      const wait = due - now;
      if (wait <= 0) {
        return;
      }
      await new Promise<void>((resolve) => {
        opts.clocks.setTimeout(resolve, wait);
      });
    },
  };
};

/** R23: the tool's own process at PRIORITY_LOW, once at start. */
export const lowerPriority = (
  setPriority: (priority: number) => void = (priority) => {
    osSetPriority(priority);
  },
): void => {
  setPriority(constants.priority.PRIORITY_LOW);
};
