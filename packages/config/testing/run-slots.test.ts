// @layer module. The slots of one vitest run: no more programs at once than there are slots, a released slot is taken by the one that waits, and the number follows the threads and the memory.
import { describe, expect, it } from 'vitest';
import { slotsOf, takeSlot } from './run-slots.ts';
import { longestWait } from './slot-wait.ts';

const GIB = 2 ** 30;

describe('the slots of a run', () => {
  it('a third program waits until one of two ends', async () => {
    const run = `slots-${String(process.pid)}`;
    const first = await takeSlot(run, 2);
    const second = await takeSlot(run, 2);
    const seen = { third: false };
    const third = takeSlot(run, 2).then((release) => {
      seen.third = true;
      return release;
    });
    // Another run's slots are its own: this one is free at once, after a full look at the taken ones.
    await (
      await takeSlot(`${run}-other`, 2)
    )();
    expect(seen.third).toBe(false);

    await first();
    await (
      await third
    )();
    await second();
    expect(seen.third).toBe(true);
  });

  it.each([
    { threads: 32, memory: 64 * GIB, slots: 16 },
    { threads: 32, memory: 16 * GIB, slots: 6 },
    { threads: 2, memory: 64 * GIB, slots: 1 },
    { threads: 1, memory: GIB, slots: 1 },
  ])('$threads threads and $memory bytes hold $slots programs', ({ threads, memory, slots }) => {
    expect(slotsOf(threads, memory)).toBe(slots);
  });

  it('the longest wait of a run is told with its test, and nothing where no slot was taken', () => {
    const none = { name: 'c', meta: {} };
    expect(
      longestWait([
        { name: 'a', meta: { slotWaitMs: 40 } },
        { name: 'b', meta: { slotWaitMs: 12_340 } },
        none,
      ]),
    ).toBe('slots: longest wait 12.3 s of 2: b');
    expect(longestWait([none])).toBeNull();
  });
});
