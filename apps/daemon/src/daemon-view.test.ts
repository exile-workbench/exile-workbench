// @layer unit. The contract Status.store: the store part re-reads the store's health() on its timer, a failed read is logged and leaves it null, stop ends the timer.
import type { StoreHealth } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { storeHealth } from './ladder-ask.testing.ts';
import { keepStoreFresh } from './daemon-view.ts';

const healthAt = (checkedAtMs: number): StoreHealth =>
  storeHealth({ path: 'mem-data/state-poe2.db', checkedAtMs });

describe('store part refresh', () => {
  it('reads health at once and on each tick, a throwing read logs and reads null, and stop sets no further timer', async () => {
    const reads: (StoreHealth | Error)[] = [healthAt(1), new Error('health broke'), healthAt(3)];
    const timers: { ms: number; fn: () => void; cancelled: boolean }[] = [];
    const logged: string[] = [];
    const fresh = keepStoreFresh({
      source: {
        health: () => {
          const next = reads.shift();
          if (next === undefined || next instanceof Error) {
            throw next ?? new Error('no read left');
          }
          return next;
        },
      },
      setTimer: (ms, fn) => {
        const timer = { ms, fn, cancelled: false };
        timers.push(timer);
        return () => {
          timer.cancelled = true;
        };
      },
      log: {
        error: ({ err }, message) => {
          logged.push(`${message}: ${err.message}`);
        },
      },
    });

    expect(fresh.part.read()?.checkedAtMs).toBe(1);
    expect(timers.map((timer) => timer.ms)).toEqual([5000]);

    timers.at(-1)?.fn();
    expect(fresh.part.read()).toBeNull();
    expect(logged).toEqual(['store health did not read: health broke']);

    timers.at(-1)?.fn();
    expect(fresh.part.read()?.checkedAtMs).toBe(3);
    expect(timers).toHaveLength(3);

    await fresh.stop();
    expect(timers.at(-1)?.cancelled).toBe(true);
  });
});
