// Test kit of the daemon's job tests (ninja S8, S17; ninja-poe1 S23 R25): the shared hand-driven monotonic clock at
// 200 flush ticks, a seeded rng and the rolling-window counts. Outside modules/, so every module's tests may import it. Test code only.
import { fakeClock as sharedClock } from '@exile-workbench/config/testing';
import type { MonotonicClock } from '@exile-workbench/workers';

// A hand-driven monotonic clock: timers fire in time order only when the test advances it.
export const fakeClock = (
  startMs: number,
): {
  clock: MonotonicClock;
  advance: (ms: number) => Promise<void>;
  /** Timers armed and not yet fired or cancelled. */
  pending: () => number;
} => sharedClock({ startMs, flushTicks: 200 });
// mulberry32: a seeded uniform [0, 1).
export const seeded = (seed: number): (() => number) => {
  const s = { a: seed >>> 0 };
  return () => {
    s.a = (s.a + 0x6d2b79f5) >>> 0;
    let t = s.a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** The most sends any rolling 60000 ms window holds. */
export const mostPerWindow = (stamps: readonly number[]): number =>
  Math.max(0, ...stamps.map((s) => stamps.filter((t) => t >= s && t - s < 60_000).length));

export const gapsOf = (stamps: readonly number[]): number[] =>
  stamps.slice(1).map((s, i) => s - (stamps[i] ?? s));
