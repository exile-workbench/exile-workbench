// @layer unit. S15a AC19, R18, R4: the Logs table rows, level tones, notes and the UTC day label.
import type { LogLine, LogsAnswer } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { fmtClockSec } from '../../shell/time.ts';
import { dayLabel, LEVEL_PICKS, logNotes, logRows } from './logs-view.ts';

const TIME = 1789990060000;

const line = (over: Partial<LogLine>): LogLine => ({
  offset: 0,
  time: TIME,
  level: 'info',
  module: 'jobs',
  msg: 'tick',
  rest: '',
  ...over,
});

const answer = (over: Partial<LogsAnswer>): LogsAnswer => ({
  ok: true,
  day: '2026-10-31',
  lines: [],
  scannedBytes: 0,
  truncated: false,
  unreadable: 0,
  ...over,
});

describe('logRows', () => {
  it('level tones, a null module as a dash, the truncated and unreadable notes, and day 2026-10-31 as 31.10.2026', () => {
    const rows = logRows(
      answer({
        lines: [
          line({ offset: 0, level: 'trace' }),
          line({ offset: 10, level: 'debug' }),
          line({ offset: 20, level: 'info' }),
          line({ offset: 30, level: 'warn', module: null }),
          line({ offset: 40, level: 'error', msg: null, rest: 'reqId=r-7 job=x reqId=r-8' }),
          line({ offset: 50, level: 'fatal', msg: 'boom', rest: 'code=1' }),
        ],
      }),
    );
    expect(rows.map((r) => [r.key, r.level, r.tone])).toEqual([
      [0, 'trace', 'muted'],
      [10, 'debug', 'muted'],
      [20, 'info', 'muted'],
      [30, 'warn', 'warn'],
      [40, 'error', 'danger'],
      [50, 'fatal', 'danger'],
    ]);
    expect(rows[3]?.module).toBe('—');
    expect(rows[0]?.module).toBe('jobs');
    expect(rows[0]?.clock).toBe(fmtClockSec(TIME));
    expect(rows[0]?.clock).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(rows[4]).toMatchObject({
      msg: '',
      // The ids are the drill buttons beside the text: said once.
      rest: 'job=x',
      reqIds: ['r-7', 'r-8'],
    });
    expect(rows[5]).toMatchObject({ msg: 'boom', rest: 'code=1', reqIds: [], text: 'boom code=1' });

    expect(logNotes(answer({ truncated: true, scannedBytes: 8388608, unreadable: 4 }))).toEqual([
      { text: 'stopped after 8 MiB, older lines not read', variant: 'warn' },
      { text: '4 unreadable lines skipped', variant: 'muted' },
    ]);
    expect(logNotes(answer({}))).toEqual([]);
    expect(dayLabel('2026-10-31')).toBe('31.10.2026');
    expect(LEVEL_PICKS).toEqual(['debug', 'info', 'warn', 'error']);
  });
});
