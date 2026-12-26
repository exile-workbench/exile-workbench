// @layer unit. S14 AC37, R35: every Hub date on local time, DD.MM.YYYY and the 24-hour clock, never AM or PM.
import { describe, expect, it } from 'vitest';
import {
  fmtAgo,
  fmtClock,
  fmtClockSec,
  fmtDate,
  fmtDateTime,
  fmtDuration,
  fmtIn,
  hasTime,
} from './time.ts';

// 09.09.2026 11:40:07 local, built from local fields so the test passes in any time zone.
const AT = new Date(2026, 8, 9, 11, 40, 7).getTime();
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('time', () => {
  it('fmtDateTime 09.09.2026 11:40 with no seconds, fmtClock, fmtClockSec 11:40:07, fmtDate, fmtAgo at each step, fmtIn now and in 5 min, fmtDuration 1 h 30 min, and no AM or PM', () => {
    expect(fmtDateTime(AT)).toBe('09.09.2026 11:40');
    expect(fmtClock(AT)).toBe('11:40');
    expect(fmtClockSec(AT)).toBe('11:40:07');
    expect(fmtDate(AT)).toBe('09.09.2026');
    expect(fmtClock(new Date(2026, 0, 2, 23, 5, 0).getTime())).toBe('23:05');
    expect(fmtDateTime(new Date(2026, 0, 2, 0, 5, 0).getTime())).toBe('02.01.2026 00:05');

    expect(fmtAgo(AT, AT + 999)).toBe('just now');
    expect(fmtAgo(AT + 5 * SEC, AT)).toBe('just now');
    expect(fmtAgo(AT, AT + 59 * SEC + 999)).toBe('59 s ago');
    expect(fmtAgo(AT, AT + 5 * MIN + 30 * SEC)).toBe('5 min ago');
    expect(fmtAgo(AT, AT + 47 * HOUR + 59 * MIN)).toBe('47 h ago');
    expect(fmtAgo(AT, AT + 48 * HOUR)).toBe('2 d ago');
    expect(fmtAgo(AT, AT + 2 * DAY + 23 * HOUR)).toBe('2 d ago');
    // A zero or negative time is no time, never an age since 1970.
    expect(fmtAgo(0, AT)).toBe('never');
    expect(fmtAgo(-1, AT)).toBe('never');
    expect([hasTime(null), hasTime(0), hasTime(-5), hasTime(AT)]).toEqual([
      false,
      false,
      false,
      true,
    ]);

    expect(fmtIn(AT, AT)).toBe('now');
    expect(fmtIn(AT - SEC, AT)).toBe('now');
    expect(fmtIn(AT + 5 * MIN, AT)).toBe('in 5 min');
    expect(fmtIn(AT + 30 * SEC, AT)).toBe('in 30 s');
    expect(fmtIn(AT + 3 * HOUR, AT)).toBe('in 3 h');
    expect(fmtIn(AT + 3 * DAY, AT)).toBe('in 3 d');

    expect(fmtDuration(5400000)).toBe('1 h 30 min');
    expect(fmtDuration(59 * SEC)).toBe('59 s');
    expect(fmtDuration(59 * MIN + 59 * SEC)).toBe('59 min');
    expect(fmtDuration(2 * DAY + 5 * HOUR + 10 * MIN)).toBe('2 d 5 h');

    const outputs = [
      fmtDateTime(AT),
      fmtClock(new Date(2026, 0, 2, 13, 0, 0).getTime()),
      fmtClockSec(new Date(2026, 0, 2, 23, 59, 59).getTime()),
    ];
    expect(outputs.filter((text) => /AM|PM/u.test(text))).toEqual([]);
    expect(outputs[1]).toBe('13:00');
  });
});
