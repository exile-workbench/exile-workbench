// @layer unit. S8 Task 10 (R33): the interested time since the newest stored pass, summed over spans, on injected monotonic time.
import { describe, expect, it } from 'vitest';
import { createPassAge } from './pass-age.ts';

const SPAN_MS = 2_700_000;
const HOUR_MS = 3_600_000;
const T0 = 5_000_000;

describe('pass age', () => {
  it('two 2700000 ms spans with a 1 h gap sum, and a league not of interest answers null', () => {
    const age = createPassAge();
    expect(age.ageMs(T0)).toBeNull();

    age.markInterest(T0);
    expect(age.ageMs(T0 + SPAN_MS)).toBe(SPAN_MS);
    expect(age.ageMs(T0 + SPAN_MS + 1)).toBeNull();

    const second = T0 + SPAN_MS + HOUR_MS;
    expect(age.ageMs(second)).toBeNull();
    age.markInterest(second);
    expect(age.ageMs(second)).toBe(SPAN_MS);
    expect(age.ageMs(second + SPAN_MS)).toBe(SPAN_MS + SPAN_MS);
  });

  it('reads inside a span extend it without counting twice, and a stored pass starts the sum again', () => {
    const age = createPassAge();
    age.markInterest(T0);
    age.markInterest(T0 + 1_800_000);
    age.markInterest(T0 + 3_600_000);
    expect(age.ageMs(T0 + 3_600_000 + SPAN_MS)).toBe(3_600_000 + SPAN_MS);

    // A lapsed span, then a new read and a pass 10 min later.
    const back = T0 + 3_600_000 + SPAN_MS + HOUR_MS;
    age.markInterest(back);
    age.onPass(back + 600_000);
    expect(age.ageMs(back + 600_000)).toBe(0);
    expect(age.ageMs(back + 1_200_000)).toBe(600_000);
  });

  it('presence running holds interest with no read however long, and closing ends it at once', () => {
    const age = createPassAge();
    age.presence({ monoMs: T0, running: true });
    expect(age.ageMs(T0 + 2 * HOUR_MS)).toBe(2 * HOUR_MS);
    age.presence({ monoMs: T0 + 2 * HOUR_MS, running: false });
    expect(age.ageMs(T0 + 2 * HOUR_MS)).toBeNull();
    // A read after the close: the closed gap is not counted.
    age.markInterest(T0 + 3 * HOUR_MS);
    expect(age.ageMs(T0 + 3 * HOUR_MS + 60_000)).toBe(2 * HOUR_MS + 60_000);
  });

  it('a read keeps interest its full span after presence closes', () => {
    const age = createPassAge();
    age.presence({ monoMs: T0, running: true });
    age.markInterest(T0 + 600_000);
    age.presence({ monoMs: T0 + 1_200_000, running: false });
    expect(age.ageMs(T0 + 600_000 + SPAN_MS)).toBe(600_000 + SPAN_MS);
    expect(age.ageMs(T0 + 600_000 + SPAN_MS + 1)).toBeNull();
  });

  it('a pass stored before the first read counts from that read', () => {
    const age = createPassAge();
    age.onPass(T0);
    expect(age.ageMs(T0)).toBeNull();
    age.markInterest(T0 + HOUR_MS);
    expect(age.ageMs(T0 + HOUR_MS)).toBe(0);
    expect(age.ageMs(T0 + HOUR_MS + 60_000)).toBe(60_000);
  });
});
