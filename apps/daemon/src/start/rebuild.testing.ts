// Test double (S26 fix round W4): the daemon clock of the rebuild tests, over a wall the test holds.
// eslint-disable-next-line no-restricted-imports -- the test clock fires its short timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import type { Clock } from '../adapters/clock.ts';

// Timers this long (the 30000 ms size refresh) never fire here: the tests end long before.
const HELD_TIMER_MS = 1000;

export type Wall = { ms: number };

/** Wall time is the test's, monotonic time moves `step` per read and by a sleep, a short sleep resolves on the next macrotask. */
export const fakeClock = (wall: Wall, step = 0): Clock => {
  const mono = { ms: 0 };
  const sleep = async (ms: number): Promise<void> => {
    if (ms >= HELD_TIMER_MS) {
      return new Promise<void>(() => undefined);
    }
    mono.ms += ms;
    return new Promise<void>((resolve) => {
      onMacrotask(resolve);
    });
  };
  return {
    nowMs: () => wall.ms,
    monoMs: () => (mono.ms += step),
    sleep,
    setTimer: (ms, fn) => {
      const timer = { live: true };
      sleep(ms)
        .then(() => {
          if (timer.live) {
            fn();
          }
        })
        .catch(() => undefined);
      return () => {
        timer.live = false;
      };
    },
    random: () => 0,
    runId: () => '0'.repeat(32),
  };
};
