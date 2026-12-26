// @layer module. The fast clock of the daemon's tests on the real timers: which timer it hurries, and that its monotonic clock keeps step.
import { expect, it } from 'vitest';
import { createClock } from '../src/adapters/clock.ts';
import { hurry } from './hurried-clock.ts';

it('a hurried 2 s wait ends before a 1 s wait that keeps its time, and counts as 2 s on the clock', async () => {
  const caller = { isFast: true };
  hurry(() => caller.isFast);
  const clock = createClock();
  const ended: string[] = [];
  const from = clock.monoMs();
  const fast = clock.sleep(2000).then(() => {
    ended.push('2 s');
    return clock.monoMs() - from;
  });
  caller.isFast = false;
  const kept = clock.sleep(1000).then(() => ended.push('1 s'));

  const passed = await fast;
  await kept;

  expect(ended).toEqual(['2 s', '1 s']);
  // A timer may fire up to 1 ms early, 20 on this clock.
  expect(passed).toBeGreaterThanOrEqual(1980);
});
