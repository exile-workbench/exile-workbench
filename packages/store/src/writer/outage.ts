// Writer outage state: what makes `writable` false and the 30000 ms batch retry on the monotonic clock.
import type { StoreClocks } from '../deps.ts';

/** A failed batch is retried after 30000 ms of monotonic time. */
export const RETRY_MS = 30_000;

export type Outage = {
  /** No failing batch, no failing append, not halted. */
  readonly writable: () => boolean;
  readonly lastWriteError: () => string | null;
  /** A batch failed with a retryable error: `retry` runs after RETRY_MS of monotonic time. */
  readonly batchFailed: (detail: string, retry: () => void) => void;
  /** A batch committed: the batch and durable outages are over. */
  readonly batchCommitted: () => void;
  /** A putDurable failed retryable. Writable false with no retry timer, the durable is never retried. */
  readonly durableFailed: (detail: string) => void;
  /** A durable op committed, or the writable check passed: the durable outage is over. */
  readonly durableCommitted: () => void;
  /** A successful append clears the append outage. */
  readonly appendSucceeded: () => void;
  /** A failed or timed-out append sets writable false until the next successful one. */
  readonly appendFailed: (detail: string) => void;
  /** A retry timer is pending. */
  readonly waiting: () => boolean;
  /** Cancels the pending retry timer, true when one was pending. */
  readonly cancelRetry: () => boolean;
  /** Writable false for good, no retry fires. */
  readonly halt: (detail: string) => void;
};

export const createOutage = (clocks: StoreClocks): Outage => {
  let batchFailing = false;
  let appendFailing = false;
  let durableFailing = false;
  let halted = false;
  let lastWriteError: string | null = null;
  let cancelTimer: (() => void) | null = null;

  const cancelRetry = (): boolean => {
    if (cancelTimer === null) {
      return false;
    }
    cancelTimer();
    cancelTimer = null;
    return true;
  };

  return {
    writable: () => !halted && !batchFailing && !appendFailing && !durableFailing,
    lastWriteError: () => lastWriteError,
    batchFailed: (detail, retry) => {
      batchFailing = true;
      lastWriteError = detail;
      cancelRetry();
      if (halted) {
        return;
      }
      // The wait runs on the injected monotonic clock, never on wall time.
      cancelTimer = clocks.setTimeout(() => {
        cancelTimer = null;
        retry();
      }, RETRY_MS);
    },
    batchCommitted: () => {
      batchFailing = false;
      durableFailing = false;
    },
    durableFailed: (detail) => {
      durableFailing = true;
      lastWriteError = detail;
    },
    durableCommitted: () => {
      durableFailing = false;
    },
    appendSucceeded: () => {
      appendFailing = false;
    },
    appendFailed: (detail) => {
      appendFailing = true;
      lastWriteError = detail;
    },
    waiting: () => cancelTimer !== null,
    cancelRetry,
    halt: (detail) => {
      halted = true;
      lastWriteError = detail;
      cancelRetry();
    },
  };
};
