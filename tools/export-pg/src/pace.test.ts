// @layer unit. S11 R23, AC24: 40 MiB moved take their time at 8 MiB per second of fake monotonic time, and the priority is lowered once.
import { constants } from 'node:os';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createPacer, lowerPriority, type MonoClocks } from './pace.ts';

const MIB = 1_048_576;
const RATE = 8_388_608;

type Timer = { readonly dueMs: number; readonly fn: () => void };

/** A fake monotonic clock: timers fire only when the test advances it. */
const fakeMono = (): MonoClocks & { readonly advance: (ms: number) => Promise<void> } => {
  const state = { now: 0 };
  const timers: Timer[] = [];
  return {
    monoMs: () => state.now,
    setTimeout: (fn, ms) => {
      const timer = { dueMs: state.now + ms, fn };
      timers.push(timer);
      return () => {
        timers.splice(timers.indexOf(timer), 1);
      };
    },
    advance: async (ms) => {
      const target = state.now + ms;
      for (;;) {
        const due = timers
          .filter((t) => t.dueMs <= target)
          .toSorted((a, b) => a.dueMs - b.dueMs)[0];
        if (due === undefined) {
          break;
        }
        timers.splice(timers.indexOf(due), 1);
        state.now = due.dueMs;
        due.fn();
        await flush(5);
      }
      state.now = target;
    },
  };
};

describe('pacer', () => {
  it('40 MiB moved take at least 4800 ms of fake monotonic time with no second over 8388608 bytes, and lowerPriority calls setPriority once with PRIORITY_LOW', async () => {
    const clocks = fakeMono();
    const pacer = createPacer({ clocks, bytesPerSecond: RATE });
    const moved: { readonly atMs: number; readonly bytes: number }[] = [];
    const run = (async () => {
      for (let i = 0; i < 40; i += 1) {
        await pacer.take(MIB);
        moved.push({ atMs: clocks.monoMs(), bytes: MIB });
      }
    })();
    for (let i = 0; i < 200 && moved.length < 40; i += 1) {
      await clocks.advance(25);
    }
    await run;
    expect(moved).toHaveLength(40);
    expect(moved.at(-1)?.atMs).toBeGreaterThanOrEqual(4800);
    for (const { atMs } of moved) {
      const inSecond = moved
        .filter((m) => m.atMs >= atMs && m.atMs < atMs + 1000)
        .reduce((sum, m) => sum + m.bytes, 0);
      expect(inSecond).toBeLessThanOrEqual(RATE);
    }

    const calls: number[] = [];
    lowerPriority((priority) => {
      calls.push(priority);
    });
    expect(calls).toStrictEqual([constants.priority.PRIORITY_LOW]);
  });
});
