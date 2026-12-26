// @layer module (the real timers of the adapter). S8 final review W2: the jitter lives in the clock adapter and stays in [0, 1). S6 Task 30: runId and the abortable sleep.
import { describe, expect, it } from 'vitest';
import { createClock, nextMacrotask } from './clock.ts';

const DRAWS = 1000;

describe('clock', () => {
  const clock = createClock();

  it('random draws a finite number in [0, 1) every time, so a job arms its first wake without a RangeError', () => {
    for (let draw = 0; draw < DRAWS; draw += 1) {
      const value = clock.random();
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('runId answers 32 lower-case hex characters, a new one per call', () => {
    const first = clock.runId();
    expect(first).toMatch(/^[0-9a-f]{32}$/u);
    expect(clock.runId()).not.toBe(first);
  });

  it('sleep resolves after its time with no signal and with a signal that never aborts', async () => {
    await expect(clock.sleep(1)).resolves.toBeUndefined();
    await expect(clock.sleep(1, new AbortController().signal)).resolves.toBeUndefined();
  });

  it('sleep rejects with the reason once its signal aborts, and at once on a signal already aborted', async () => {
    const controller = new AbortController();
    const sleeping = clock.sleep(60_000, controller.signal);
    const reason = new Error('stop');
    controller.abort(reason);
    await expect(sleeping).rejects.toBe(reason);
    await expect(clock.sleep(60_000, controller.signal)).rejects.toBe(reason);
  });

  it('nextMacrotask resolves only after the pending microtasks run, on a real macrotask (S5 AC54)', async () => {
    const seen: string[] = [];
    const hop = nextMacrotask().then(() => {
      seen.push('hop');
    });
    for (let turn = 0; turn < 50; turn += 1) {
      await Promise.resolve();
    }
    seen.push('microtasks');
    await hop;
    expect(seen).toEqual(['microtasks', 'hop']);
  });
});
