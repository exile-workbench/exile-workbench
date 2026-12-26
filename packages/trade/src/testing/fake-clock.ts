// A hand-driven monotonic and wall clock for bank tests (R33): nothing moves until the test advances it.
import type { Cancel, MonotonicClock, WallClock } from '../bank/types.ts';

export type FakeClock = {
  readonly mono: MonotonicClock;
  readonly wall: WallClock;
  /**
   * Moves both clocks by `ms`, firing due timers in time order, same-time timers in set order. No promise
   * continuation runs between two timers: a test whose timers wait on promises steps in small advances
   * with a flush between them, or uses `advanceSettled`.
   */
  advance: (ms: number) => void;
  /** As `advance`, draining every promise continuation before the first timer and after each one. */
  advanceSettled: (ms: number) => Promise<void>;
  /** Steps the wall clock alone, forward or back. */
  stepWall: (ms: number) => void;
  pendingTimers: () => number;
  /** The monotonic instant of the earliest pending timer, `null` when none is set. */
  nextDueMs: () => number | null;
};

type Timer = { readonly at: number; readonly seq: number; readonly fn: () => void };

/** A test's advance fires far fewer: past this a timer re-arms without progress, and the test fails fast. */
const MAX_TIMERS_PER_ADVANCE = 100_000;

/** Promise continuations a drain lets run: deeper than any chain a bank save or answer builds. */
const DRAIN_TICKS = 200;

// Runs the queued promise continuations without a macrotask (the adapters own those).
const drain = async (): Promise<void> => {
  for (let tick = 0; tick < DRAIN_TICKS; tick += 1) {
    await Promise.resolve();
  }
};

// The timers fired so far in one advance plus this one. Past the cap a wake loop throws.
const counted = (fired: number): number => {
  if (fired >= MAX_TIMERS_PER_ADVANCE) {
    throw new Error(
      `fake clock: more than ${String(MAX_TIMERS_PER_ADVANCE)} timers in one advance, a wake loop. Fix: the code under test re-arms without progress.`,
    );
  }
  return fired + 1;
};

const earliest = (timers: readonly Timer[]): Timer | undefined =>
  timers.reduce<Timer | undefined>(
    (best, t) =>
      best === undefined || t.at < best.at || (t.at === best.at && t.seq < best.seq) ? t : best,
    undefined,
  );

export const createFakeClock = (opts: { monoMs?: number; wallMs?: number } = {}): FakeClock => {
  let monoNow = opts.monoMs ?? 0;
  let wallNow = opts.wallMs ?? 0;
  let seq = 0;
  const timers: Timer[] = [];

  const setTimer = (ms: number, fn: () => void): Cancel => {
    seq += 1;
    const timer: Timer = { at: monoNow + Math.max(0, ms), seq, fn };
    timers.push(timer);
    return () => {
      const i = timers.indexOf(timer);
      if (i >= 0) {
        timers.splice(i, 1);
      }
    };
  };

  // Fires the next timer due by `target` (one a callback sets for a reached instant included), false when none.
  const fireNext = (target: number): boolean => {
    const next = earliest(timers);
    if (next === undefined || next.at > target) {
      return false;
    }
    timers.splice(timers.indexOf(next), 1);
    wallNow += next.at - monoNow;
    monoNow = next.at;
    next.fn();
    return true;
  };
  const moveTo = (target: number): void => {
    wallNow += target - monoNow;
    monoNow = target;
  };

  return {
    mono: { now: () => monoNow, setTimer },
    wall: { now: () => wallNow },
    advance: (ms) => {
      const target = monoNow + ms;
      let fired = 0;
      while (fireNext(target)) {
        fired = counted(fired);
      }
      moveTo(target);
    },
    advanceSettled: async (ms) => {
      const target = monoNow + ms;
      await drain();
      let fired = 0;
      while (fireNext(target)) {
        fired = counted(fired);
        await drain();
      }
      moveTo(target);
    },
    stepWall: (ms) => {
      wallNow += ms;
    },
    pendingTimers: () => timers.length,
    nextDueMs: () => earliest(timers)?.at ?? null,
  };
};
