// @layer unit. S6 R7, AC7: a failed trade-data load retries after 5000 ms, x1.5 each, capped at 60000 ms, at most 20 attempts.
import { describe, expect, it } from 'vitest';
import { loadTradeDataWithRetry } from './trade-data-retry.ts';

type Timer = { readonly at: number; readonly fire: () => void };

/** A fake clock: `wait` parks until `advance` passes its due time, and each attempt records the time it started. */
const fakeRun = (results: readonly boolean[]) => {
  const state: { now: number; timers: Timer[]; starts: number[] } = {
    now: 0,
    timers: [],
    starts: [],
  };
  const ports = {
    attempt: async () => {
      state.starts.push(state.now);
      return Promise.resolve(results[state.starts.length - 1] ?? false);
    },
    wait: async (ms: number) =>
      new Promise<void>((resolve) => {
        state.timers.push({ at: state.now + ms, fire: resolve });
      }),
  };
  const advance = async (ms: number) => {
    const end = state.now + ms;
    for (;;) {
      // Drains the promise chains a fired timer starts before the next timer is looked for.
      for (let turn = 0; turn < 50; turn += 1) {
        await Promise.resolve();
      }
      const due = state.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) {
        break;
      }
      state.timers = state.timers.filter((t) => t !== due);
      state.now = due.at;
      due.fire();
    }
    state.now = end;
  };
  return { state, ports, advance };
};

describe('trade-data retry', () => {
  it('3 failures on a fake clock retry after 5000, 7500 and 11250 ms and the 21st attempt never starts', async () => {
    const three = fakeRun([false, false, false, true]);
    const load = loadTradeDataWithRetry(three.ports);

    expect(await load.first).toBe(false);
    await three.advance(4999);
    expect(three.state.starts).toEqual([0]);
    await three.advance(24_000);
    expect(three.state.starts).toEqual([0, 5000, 12_500, 23_750]);
    expect(await load.settled).toBe(true);

    const never = fakeRun([]);
    const failing = loadTradeDataWithRetry(never.ports);
    await never.advance(3_600_000);

    expect(await failing.settled).toBe(false);
    expect(never.state.starts).toHaveLength(20);
    const waits = never.state.starts.slice(1).map((at, i) => at - (never.state.starts[i] ?? 0));
    expect(Math.max(...waits)).toBe(60_000);
    expect(never.state.timers).toEqual([]);
  });

  it('a first load that succeeds starts no retry', async () => {
    const ok = fakeRun([true]);
    const load = loadTradeDataWithRetry(ok.ports);

    expect(await load.first).toBe(true);
    await ok.advance(3_600_000);
    expect(await load.settled).toBe(true);
    expect(ok.state.starts).toEqual([0]);
  });
});
