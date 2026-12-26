// @layer unit. S12b R20, AC23: the next cut is a hint off the listing's age and the section's schedule.
import { describe, expect, it } from 'vitest';
import { nextCut } from './cut.ts';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

describe('next cut', () => {
  it('ask 100 first seen 11 h ago at 10 % and 12 h answers listedHours 11, dueInHours 1, due false, target 90, 90 % gives target 10, and percent 0 or hours 0 answer null', () => {
    const base = {
      ask: 100,
      firstSeenMs: NOW - 11 * HOUR - 5,
      nowMs: NOW,
      cutPercent: 10,
      cutHours: 12,
    };
    expect(nextCut(base)).toEqual({ listedHours: 11, dueInHours: 1, due: false, target: 90 });
    expect(nextCut({ ...base, cutPercent: 90 })?.target).toBe(10);
    expect(nextCut({ ...base, cutHours: 11 })).toEqual({
      listedHours: 11,
      dueInHours: 0,
      due: true,
      target: 90,
    });
    expect(nextCut({ ...base, cutPercent: 0 })).toBeNull();
    expect(nextCut({ ...base, cutHours: 0 })).toBeNull();
    expect(nextCut({ ...base, ask: null })).toBeNull();
    expect(nextCut({ ...base, ask: 0 })).toBeNull();
  });
});
