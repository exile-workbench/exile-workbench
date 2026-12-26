// A fake monotonic clock for the tool's tests: timers fire only when a test advances it, in due order.
import type { MonoClocks } from '../src/pace.ts';

type Timer = { readonly dueMs: number; readonly seq: number; readonly fn: () => void };

export type FakeMono = MonoClocks & {
  /** Fires every timer due up to now + ms, letting microtasks run after each. */
  readonly advanceAsync: (ms: number) => Promise<void>;
};

export const createFakeMono = (): FakeMono => {
  const state = { now: 0, seq: 0 };
  const timers = new Set<Timer>();
  const nextDue = (target: number): Timer | undefined =>
    [...timers]
      .filter((timer) => timer.dueMs <= target)
      .toSorted((a, b) => (a.dueMs === b.dueMs ? a.seq - b.seq : a.dueMs - b.dueMs))[0];
  return {
    monoMs: () => state.now,
    setTimeout: (fn, ms) => {
      const timer = { dueMs: state.now + Math.max(0, ms), seq: state.seq, fn };
      state.seq += 1;
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
    advanceAsync: async (ms) => {
      const target = state.now + ms;
      for (let timer = nextDue(target); timer !== undefined; timer = nextDue(target)) {
        timers.delete(timer);
        state.now = timer.dueMs;
        timer.fn();
        await Promise.resolve();
      }
      state.now = target;
    },
  };
};
