// @layer unit. S1 R6 / AC6: recorded search answers pass with their totals, absent members read as R6 says, and each bad shape fails at its path.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { runCase } from '../../fixtures/mutate.ts';
import { trade2SearchAnswerCase } from '../../fixtures/trade2-search.cases.ts';
import { parseJsonText } from '../json.ts';
import { parseTrade2Search } from './search.ts';

const json = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`not JSON: ${parsed.error}`);
  }
  return parsed.value;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A recording is a wrapper: its `body` member is the answer as JSON text.
const recordedAnswer = (name: string): Readonly<Record<string, unknown>> => {
  const wrapper = json(readFixture(`packages/contracts/fixtures/trade2/${name}.json`));
  const body = isRecord(wrapper) ? wrapper['body'] : undefined;
  const answer = typeof body === 'string' ? json(body) : undefined;
  if (!isRecord(answer)) {
    throw new Error(`${name} holds no answer object`);
  }
  return answer;
};

const without = (
  record: Readonly<Record<string, unknown>>,
  key: string,
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

const totalOf = (raw: unknown): unknown => {
  const parsed = parseTrade2Search(raw);
  return parsed.ok && 'total' in parsed.value ? parsed.value.total : 'not an answer';
};

describe('search answer', () => {
  it('the securable, online and b1 recordings pass with their totals, a missing or null total is null, a missing result is empty, and a missing id, an object result or 101 ids fail at that path', () => {
    const b1 = recordedAnswer('b1');
    expect(totalOf(recordedAnswer('f/search-securable'))).toBe(10000);
    expect(totalOf(recordedAnswer('f/search-online'))).toBe(163);
    expect(totalOf(b1)).toBe(b1['total']);
    expect(b1['total']).toBe(10000);

    const parsedB1 = parseTrade2Search(b1);
    expect(parsedB1.ok && 'result' in parsedB1.value ? parsedB1.value.result : []).toEqual(
      b1['result'],
    );

    expect(totalOf(without(b1, 'total'))).toBeNull();
    expect(totalOf({ ...b1, total: null })).toBeNull();
    expect(parseTrade2Search(without(b1, 'result'))).toMatchObject({
      ok: true,
      value: { result: [], total: 10000 },
    });
    expect(parseTrade2Search({ result: [], total: 0 })).toEqual({
      ok: true,
      value: { result: [], total: 0 },
    });

    const rows = runCase(trade2SearchAnswerCase);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows.map((row) => row.label)).toEqual([
      'search-securable',
      'search-online',
      'b1',
      'r3',
      'delete id',
      'result an object',
      '101 ids',
      'listing id with a dash',
      'total -1',
      'total 1.5',
      'complexity a string',
      'inexact a string',
    ]);
  });

  it('an unknown member at the root is kept (R2)', () => {
    expect(parseTrade2Search({ result: [], extra: { a: 1 } })).toEqual({
      ok: true,
      value: { result: [], total: null, extra: { a: 1 } },
    });
  });
});
