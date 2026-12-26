// The one clock adapter of the daemon: wall and monotonic time read, timers set, jitter and run ids drawn here only, tests pass a fake in its place.
import { randomBytes, randomInt } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';

/** The jitter's resolution: 2^47 steps of [0, 1). randomInt needs max below 2^48 (2^48 throws RangeError). */
const RNG_STEPS = 2 ** 47;

/** A run id's random bytes: 16 bytes, 32 hex characters. */
const RUN_ID_BYTES = 16;

export type Clock = {
  readonly nowMs: () => number;
  readonly monoMs: () => number;
  /** Resolves after `ms`, rejects with the signal's reason once it aborts; the one timer home of the daemon (TS-ASYNC-11). */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Calls `fn` once after `ms` unless the returned cancel ran first (the bank's MonotonicClock). */
  readonly setTimer: (ms: number, fn: () => void) => () => void;
  /** Uniform in [0, 1): the background jobs' jitter (ADR-0003). */
  readonly random: () => number;
  /** 32 hex characters from 16 random bytes: one pricing run's id. */
  readonly runId: () => string;
};

const abortReason = (signal: AbortSignal): Error =>
  signal.reason instanceof Error ? signal.reason : new Error('aborted', { cause: signal.reason });

const sleep = async (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    if (signal === undefined) {
      setTimeout(resolve, ms);
      return;
    }
    if (signal.aborted) {
      reject(abortReason(signal));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });

/** One macrotask hop, not a wait: the store's yieldMacrotask (S5 AC54). */
export const nextMacrotask = async (): Promise<void> => setImmediate();

export const createClock = (): Clock => ({
  nowMs: () => Date.now(),
  monoMs: () => performance.now(),
  sleep,
  setTimer: (ms, fn) => {
    const timer = setTimeout(fn, ms);
    return () => {
      clearTimeout(timer);
    };
  },
  random: () => randomInt(RNG_STEPS) / RNG_STEPS,
  runId: () => randomBytes(RUN_ID_BYTES).toString('hex'),
});
