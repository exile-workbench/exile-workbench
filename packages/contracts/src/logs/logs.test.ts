// @layer unit. S15a R11: the logs query, line and answers parse strict, the query coerces its querystring and fills its defaults.
import { describe, expect, it } from 'vitest';
import { parseWith } from '../common/parse.ts';
import {
  LOG_LEVEL_WORDS,
  LogDaysAnswerSchema,
  LogLineSchema,
  LogsAnswerSchema,
  LogsQuerySchema,
} from './index.ts';

const query = (raw: unknown): unknown => {
  const parsed = parseWith(LogsQuerySchema, 'LogsQuery', raw);
  return parsed.ok ? parsed.value : 'refused';
};

const LINE = {
  offset: 0,
  time: 1761900000000,
  level: 'info',
  module: 'jobs',
  msg: null,
  rest: 'job=ninja-poe2',
} as const;

describe('logs contracts', () => {
  it('valid queries, lines and answers parse, an unknown level, n 0 and 2001, day 2026-1-1 and ../x and an extra key refuse, and an absent n reads 500 and an absent level info', () => {
    expect(LOG_LEVEL_WORDS).toEqual(['trace', 'debug', 'info', 'warn', 'error', 'fatal']);
    expect(query({})).toEqual({ level: 'info', n: 500 });
    expect(query({ day: '2026-10-31', level: 'warn', contains: 'shop', n: '2000' })).toEqual({
      day: '2026-10-31',
      level: 'warn',
      contains: 'shop',
      n: 2000,
    });
    expect(query({ n: '1' })).toEqual({ level: 'info', n: 1 });
    expect(query({ level: 'loud' })).toBe('refused');
    expect(query({ n: '0' })).toBe('refused');
    expect(query({ n: '2001' })).toBe('refused');
    expect(query({ day: '2026-1-1' })).toBe('refused');
    expect(query({ day: '../x' })).toBe('refused');
    expect(query({ contains: '' })).toBe('refused');
    expect(query({ contains: 'x'.repeat(201) })).toBe('refused');
    expect(query({ extra: '1' })).toBe('refused');

    expect(LogLineSchema.safeParse(LINE).success).toBe(true);
    expect(LogLineSchema.safeParse({ ...LINE, level: 'loud' }).success).toBe(false);
    expect(LogLineSchema.safeParse({ ...LINE, extra: 1 }).success).toBe(false);

    const answer = {
      ok: true,
      day: '2026-10-31',
      lines: [LINE],
      scannedBytes: 10,
      truncated: false,
      unreadable: 0,
    };
    expect(LogsAnswerSchema.safeParse(answer).success).toBe(true);
    expect(LogsAnswerSchema.safeParse({ ...answer, day: null, lines: [] }).success).toBe(true);
    expect(LogsAnswerSchema.safeParse({ ...answer, extra: 1 }).success).toBe(false);
    expect(LogsAnswerSchema.safeParse({ ...answer, ok: false }).success).toBe(false);

    expect(LogDaysAnswerSchema.safeParse({ ok: true, days: ['2026-10-31'] }).success).toBe(true);
    expect(LogDaysAnswerSchema.safeParse({ ok: true, days: [], extra: 1 }).success).toBe(false);
  });
});
