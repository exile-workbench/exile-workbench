// How one part of the daemon tells another that it is at work: createInFlight, waitWhile.
import type { Clock } from './adapters/clock.ts';

export type InFlight = {
  readonly any: () => boolean;
  /** Counts `work` until it has settled. */
  readonly during: <T>(work: () => Promise<T>) => Promise<T>;
};

export const createInFlight = (): InFlight => {
  let now = 0;
  return {
    any: () => now > 0,
    during: async (work) => {
      now += 1;
      try {
        return await work();
      } finally {
        now -= 1;
      }
    },
  };
};

/** Between two looks whether the other work is done. */
const LOOK_MS = 250;

/** Rejects once the signal is aborted. */
export const waitWhile = async (
  isBusy: () => boolean,
  sleep: Clock['sleep'],
  signal: AbortSignal,
): Promise<void> => {
  while (isBusy()) {
    await sleep(LOOK_MS, signal);
  }
};
