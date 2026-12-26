// @layer unit. S15c Task 11 (R33, AC44): the range slider's arithmetic.
import { describe, expect, it } from 'vitest';
import {
  ceilingFor,
  clampRange,
  dragThumb,
  keyMove,
  moveHi,
  moveLo,
  niceStep,
  PAGE_STEPS,
  pressThumb,
  stepFor,
  thumbMove,
  typedRange,
} from './slider.ts';

const TRACK = { min: 0, max: 100 } as const;

describe('range slider arithmetic', () => {
  it('stepFor 80, 9000 and integer 3 answer 0.1, 20 and 1, the moved lower thumb clamps at the upper, Home on the upper thumb lands on min', () => {
    expect(stepFor(80, { integer: false })).toBe(0.1);
    expect(stepFor(9000, { integer: false })).toBe(20);
    expect(stepFor(3, { integer: true })).toBe(1);
    expect(stepFor(0, { integer: false })).toBe(0.1);
    expect(niceStep(0.3)).toBe(0.5);
    expect(niceStep(-1)).toBe(1);

    expect(moveLo([80, 50], TRACK)).toEqual([50, 50]);
    expect(moveHi([50, 20], TRACK)).toEqual([50, 50]);
    expect(clampRange([120, -5], TRACK)).toEqual([0, 100]);
    expect(clampRange([70, 30], TRACK)).toEqual([30, 70]);
    expect(thumbMove([40, 40], [40, 41], { active: 0, ...TRACK })).toEqual([40, 40]);
    expect(thumbMove([10, 40], [10, 39], { active: 1, ...TRACK })).toEqual([10, 39]);

    expect(keyMove([20, 60], { active: 1, key: 'Home' }, { step: 1, ...TRACK })).toEqual([20, 20]);
    expect(keyMove([20, 60], { active: 0, key: 'Home' }, { step: 1, ...TRACK })).toEqual([0, 60]);
    expect(keyMove([20, 60], { active: 0, key: 'End' }, { step: 1, ...TRACK })).toEqual([60, 60]);
    expect(keyMove([20, 60], { active: 1, key: 'PageUp' }, { step: 1, ...TRACK })).toEqual([
      20,
      60 + PAGE_STEPS,
    ]);
    expect(keyMove([20, 60], { active: 0, key: 'PageDown' }, { step: 1, ...TRACK })).toEqual([
      10, 60,
    ]);
    expect(keyMove([20, 60], { active: 0, key: 'ArrowLeft' }, { step: 1, ...TRACK })).toBeNull();
  });

  it('an empty field is no bound, a crossed pair or a word keeps the last good range and says why at its field, and an open track refuses no high value', () => {
    const typed = (lo: string, hi: string, o: { open?: boolean; edited?: 'lo' } = {}) =>
      typedRange(
        { lo, hi },
        { ...TRACK, open: o.open ?? false, edited: o.edited ?? 'hi', last: [20, 60] },
      );
    expect(typed('40', '')).toEqual({ lo: 40, hi: 100, bad: null });
    expect(typed('', '0')).toEqual({ lo: 0, hi: 0, bad: null });
    expect(typed('', '')).toEqual({ lo: 0, hi: 100, bad: null });
    const kept = { lo: 20, hi: 60 };
    expect(typed('40', '10')).toEqual({
      ...kept,
      bad: { which: 'hi', why: 'lower than the minimum' },
    });
    expect(typed('70', '60', { edited: 'lo' })).toEqual({
      ...kept,
      bad: { which: 'lo', why: 'higher than the maximum' },
    });
    expect(typed('abc', '50')).toEqual({ ...kept, bad: { which: 'lo', why: 'type a number' } });
    expect(typed('', '900')).toEqual({
      lo: 0,
      hi: 100,
      bad: { which: 'hi', why: 'outside 0 – 100' },
    });
    expect(typed('900', '')).toEqual({ ...kept, bad: { which: 'lo', why: 'outside 0 – 100' } });
    expect(typed('900', '', { open: true })).toEqual({ lo: 900, hi: Infinity, bad: null });
    expect(typed('', '900', { open: true })).toEqual({ lo: 0, hi: 900, bad: null });
  });

  it('the ceiling rounds up to the step and a press picks the nearer thumb, both boxes deciding by the first move', () => {
    expect(ceilingFor([10, null, 79.31], 0.1)).toBe(79.4);
    expect(ceilingFor([], 1)).toBe(0);
    expect(pressThumb(10, [0, 100], 5)).toBe(0);
    expect(pressThumb(90, [0, 100], 5)).toBe(1);
    expect(pressThumb(50, [49, 51], 5)).toBeNull();
    expect([dragThumb(-2), dragThumb(3), dragThumb(0)]).toEqual([0, 1, null]);
  });
});
