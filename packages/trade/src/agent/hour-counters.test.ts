// @layer unit. S34 R9, AC9: the doors' searches and fetches over the rolling hour, pruned on every add and read, at most 10000 instants.
import { describe, expect, it } from 'vitest';
import { createHourCounter } from './hour-counters.ts';

const counterAt = (clock: { now: number }, max = 10_000) =>
  createHourCounter({ windowMs: 3_600_000, max, now: () => clock.now });

describe('hour counter', () => {
  it('3 searches and 5 fetches with the clock moved 3600001 ms past the first two read 1 search, and the 10001st instant drops the oldest', () => {
    const clock = { now: 0 };
    const searches = counterAt(clock);
    const fetches = counterAt(clock);
    searches.add();
    searches.add();
    fetches.add();
    fetches.add();
    clock.now = 1_000;
    searches.add();
    fetches.add();
    fetches.add();
    fetches.add();
    clock.now = 3_600_001;
    expect(searches.count()).toBe(1);
    expect(fetches.count()).toBe(3);

    const capped = counterAt(clock, 10_000);
    for (let i = 0; i < 10_001; i += 1) {
      capped.add();
    }
    expect(capped.count()).toBe(10_000);
  });

  it('an instant exactly one window old has left it', () => {
    const clock = { now: 0 };
    const counter = counterAt(clock);
    counter.add();
    clock.now = 3_599_999;
    expect(counter.count()).toBe(1);
    clock.now = 3_600_000;
    expect(counter.count()).toBe(0);
  });
});
