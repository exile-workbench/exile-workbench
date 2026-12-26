// @layer unit. S12b R7: a deferral doubles from 2 intervals to the 32-interval cap.
import { describe, expect, it } from 'vitest';
import { deferredUntilOf } from './deferral.ts';

const NOW = 1_000_000;
const INTERVAL = 1_800_000;

describe('market-watch deferral', () => {
  it('misses 1 to 6 give 2, 4, 8, 16, 32 and 32 intervals, and a negative or non-integer misses reads as 0', () => {
    expect(
      [1, 2, 3, 4, 5, 6].map(
        (misses) =>
          (deferredUntilOf({ misses, intervalMs: INTERVAL, nowMs: NOW }) - NOW) / INTERVAL,
      ),
    ).toEqual([2, 4, 8, 16, 32, 32]);
    // Read as 0: the same deferral as a count of 0.
    expect(deferredUntilOf({ misses: -3, intervalMs: INTERVAL, nowMs: NOW })).toBe(
      deferredUntilOf({ misses: 0, intervalMs: INTERVAL, nowMs: NOW }),
    );
    expect(deferredUntilOf({ misses: 1.5, intervalMs: INTERVAL, nowMs: NOW })).toBe(
      deferredUntilOf({ misses: 0, intervalMs: INTERVAL, nowMs: NOW }),
    );
    expect(deferredUntilOf({ misses: 0, intervalMs: INTERVAL, nowMs: NOW })).toBe(NOW + INTERVAL);
  });
});
