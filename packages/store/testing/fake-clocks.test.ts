// @layer unit. S5 R24: row times come from the wall clock, every wait from the monotonic clock.
import { describe, expect, it } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from './fake-clocks.ts';

const TWO_HOURS_MS = 7_200_000;
const RETRY_MS = 30_000;
const WALL_START_MS = 1_790_000_000_000;

describe('fake clocks', () => {
  it('the wall clock steps back 2 h without moving the monotonic clock and a timer fires on monotonic time only', () => {
    const wall = new FakeWallClock(WALL_START_MS);
    const mono = new FakeMonoClock();
    const clocks = fakeStoreClocks(wall, mono);
    const fired: number[] = [];
    clocks.setTimeout(() => fired.push(clocks.monoMs()), RETRY_MS);

    wall.advance(-TWO_HOURS_MS);

    expect(clocks.nowMs()).toBe(WALL_START_MS - TWO_HOURS_MS);
    expect(clocks.monoMs()).toBe(0);
    expect(fired).toEqual([]);

    wall.set(WALL_START_MS + TWO_HOURS_MS);
    mono.advance(RETRY_MS - 1);

    expect(fired).toEqual([]);

    mono.advance(1);

    expect(fired).toEqual([RETRY_MS]);
    expect(mono.pending()).toBe(0);
  });

  it('advance fires due timers in due order, a timer set while firing too, and a cancelled one never', () => {
    const mono = new FakeMonoClock();
    const fired: string[] = [];
    mono.setTimeout(() => fired.push('b@20'), 20);
    mono.setTimeout(() => {
      fired.push('a@10');
      mono.setTimeout(() => fired.push('c@15'), 5);
    }, 10);
    const cancel = mono.setTimeout(() => fired.push('x@12'), 12);
    mono.setTimeout(() => fired.push('d@40'), 40);
    cancel();

    mono.advance(30);

    expect(fired).toEqual(['a@10', 'c@15', 'b@20']);
    expect(mono.monoMs()).toBe(30);
    expect(mono.pending()).toBe(1);
  });

  it('advance refuses a negative step', () => {
    const mono = new FakeMonoClock();

    expect(() => {
      mono.advance(-1);
    }).toThrow(RangeError);
    expect(mono.monoMs()).toBe(0);
  });

  it('advanceAsync lets a microtask scheduled by one timer run before the next timer fires', async () => {
    const mono = new FakeMonoClock();
    const seen: string[] = [];
    mono.setTimeout(() => {
      queueMicrotask(() => seen.push('micro after 10'));
    }, 10);
    mono.setTimeout(() => seen.push('timer 20'), 20);

    await mono.advanceAsync(20);

    expect(seen).toEqual(['micro after 10', 'timer 20']);
    expect(mono.monoMs()).toBe(20);
  });
});
