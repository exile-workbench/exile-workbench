// @layer unit. S8 Task 4 (R4): the job's own pacing of poe.ninja downloads on the monotonic clock.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BACKGROUND_SPACING_MS,
  DOWNLOADS_PER_WINDOW,
  PACING_WINDOW_MS,
  pacingAllows,
} from './pacing.ts';

const priorities = ['click', 'background'] as const;

/** Downloads in the rolling window that ends at `at`, the download at `at` included. */
const inWindow = (stamps: readonly number[], at: number): number =>
  stamps.filter((s) => s <= at && at - s < PACING_WINDOW_MS).length;

describe('pacing', () => {
  it('background asks wait 61000 ms, click allows 3 in a rolling 60000 ms and no priority passes a fourth', () => {
    expect(BACKGROUND_SPACING_MS).toBe(61000);
    expect(PACING_WINDOW_MS).toBe(60000);
    expect(DOWNLOADS_PER_WINDOW).toBe(3);

    expect(pacingAllows([], 'background', 0)).toEqual({ ok: true });
    expect(pacingAllows([1000], 'background', 61999)).toEqual({ ok: false, untilMs: 62000 });
    expect(pacingAllows([1000], 'background', 62000)).toEqual({ ok: true });

    expect(pacingAllows([], 'click', 0)).toEqual({ ok: true });
    expect(pacingAllows([0, 10], 'click', 20)).toEqual({ ok: true });
    expect(pacingAllows([0, 10, 20], 'click', 59999)).toEqual({ ok: false, untilMs: 60000 });
    expect(pacingAllows([0, 10, 20], 'click', 60000)).toEqual({ ok: true });
    expect(pacingAllows([0, 10, 20, 60000], 'click', 60009)).toEqual({ ok: false, untilMs: 60010 });

    // A fourth in the window is refused at either priority.
    expect(pacingAllows([0, 1, 2], 'background', 59999)).toEqual({ ok: false, untilMs: 61002 });

    // Property: a schedule that downloads at the first allowed moment never holds a fourth download
    // in any rolling 60000 ms, and background downloads stay at least 61000 ms apart.
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            gapMs: fc.integer({ min: 0, max: 130000 }),
            priority: fc.constantFrom(...priorities),
          }),
          { maxLength: 40 },
        ),
        (asks) => {
          const stamps: number[] = [];
          let now = 0;
          for (const ask of asks) {
            now += ask.gapMs;
            const answer = pacingAllows(stamps, ask.priority, now);
            if (!answer.ok) {
              expect(answer.untilMs).toBeGreaterThan(now);
              expect(pacingAllows(stamps, ask.priority, answer.untilMs)).toEqual({ ok: true });
              expect(pacingAllows(stamps, ask.priority, answer.untilMs - 1).ok).toBe(false);
              now = answer.untilMs;
            }
            if (ask.priority === 'background' && stamps.length > 0) {
              expect(now - Math.max(...stamps)).toBeGreaterThanOrEqual(BACKGROUND_SPACING_MS);
            }
            stamps.push(now);
            expect(inWindow(stamps, now)).toBeLessThanOrEqual(DOWNLOADS_PER_WINDOW);
          }
        },
      ),
    );
  });
});
