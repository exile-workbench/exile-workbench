// @layer unit. S12c R1, R2 / AC1, AC2: the PoE1-shape history answer passes, a bad record refuses the whole answer at its index and member, and the error body is a TradeError body.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { trade2HistoryAnswerCase } from '../../fixtures/trade2-history.cases.ts';
import { runCase } from '../../fixtures/mutate.ts';
import { parseJsonText } from '../json.ts';
import { parseTradeErrorBody } from './error-body.ts';
import { parseTrade2History, Trade2HistoryAnswerSchema } from './history.ts';

const DIR = 'packages/contracts/fixtures/trade2/history';

const textOf = (name: string): string => readFixture(`${DIR}/${name}`);

const jsonOf = (name: string): unknown => {
  const parsed = parseJsonText(textOf(name));
  if (!parsed.ok) {
    throw new Error(`${name} is not JSON: ${parsed.error}`);
  }
  return parsed.value;
};

const firstPath = (raw: unknown): readonly PropertyKey[] | 'parsed' => {
  const parsed = parseTrade2History(raw);
  return parsed.ok ? 'parsed' : (parsed.error.issues[0]?.path ?? []);
};

const RECORD = {
  item_id: 'a'.repeat(64),
  time: '2026-09-01T12:00:00Z',
  price: { amount: 3, currency: 'divine' },
  item: { id: 'a'.repeat(64) },
} as const;

const withRecord = (patch: Readonly<Record<string, unknown>>): unknown => ({
  result: [RECORD, { ...RECORD, ...patch }],
});

describe('trade2 history answer', () => {
  it('poe2-empty passes with 0 records and poe1-shape-synthetic with 3, and missing-time, missing-price and not-object each fail naming the record index and member', () => {
    const empty = parseTrade2History(jsonOf('poe2-empty.json'));
    expect(empty.ok && 'result' in empty.value ? empty.value.result.length : -1).toBe(0);
    const synthetic = parseTrade2History(jsonOf('poe1-shape-synthetic.json'));
    expect(synthetic.ok && 'result' in synthetic.value ? synthetic.value.result.length : -1).toBe(
      3,
    );
    expect(firstPath(jsonOf('missing-time.json'))).toEqual(['result', 0, 'time']);
    expect(firstPath(jsonOf('missing-price.json'))).toEqual(['result', 1, 'price']);
    expect(firstPath(jsonOf('not-object.json'))).toEqual(['result', 0, 'item']);
    const rows = runCase(trade2HistoryAnswerCase);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows).toHaveLength(12);
  });

  it('extra-member passes with the unnamed members dropped from the record and kept inside item, and JSON.stringify of the parsed item equals the fixture item text', () => {
    const text = textOf('extra-member.json');
    const parsed = Trade2HistoryAnswerSchema.safeParse(jsonOf('extra-member.json'));
    expect(parsed.success).toBe(true);
    const record = parsed.success ? parsed.data.result[0] : undefined;
    expect(record === undefined ? [] : Object.keys(record)).toEqual([
      'item_id',
      'time',
      'price',
      'item',
    ]);
    expect(record?.item['extra']).toEqual({ a: 1 });
    const itemText = text.slice(
      text.indexOf('"item":{') + '"item":'.length,
      text.indexOf(',"note"'),
    );
    expect(JSON.stringify(record?.item)).toBe(itemText);
  });

  it('a time with no offset, an empty item_id, a non-finite amount, an empty currency and a result that is not an array each refuse the whole answer, never a partial list', () => {
    expect(firstPath(withRecord({ time: '2026-09-01T12:00:00' }))).toEqual(['result', 1, 'time']);
    expect(firstPath(withRecord({ item_id: '' }))).toEqual(['result', 1, 'item_id']);
    expect(firstPath(withRecord({ price: { amount: Infinity, currency: 'divine' } }))).toEqual([
      'result',
      1,
      'price',
      'amount',
    ]);
    expect(firstPath(withRecord({ price: { amount: 1, currency: '' } }))).toEqual([
      'result',
      1,
      'price',
      'currency',
    ]);
    expect(firstPath({ result: { 0: RECORD } })).toEqual(['result']);
    expect(Trade2HistoryAnswerSchema.safeParse(withRecord({ time: 'x' })).success).toBe(false);
    expect(firstPath(withRecord({}))).toBe('parsed');
  });

  it('error-body parses as a TradeError body with code 8 through parseTradeErrorBody, and the history schema refuses it', () => {
    const body = jsonOf('error-body.json');
    expect(parseTradeErrorBody(body)).toEqual({
      ok: true,
      value: { kind: 'trade-error-body', code: 8, message: 'Unauthorized' },
    });
    expect(Trade2HistoryAnswerSchema.safeParse(body).success).toBe(false);
    const parsed = parseTrade2History(body);
    expect(parsed.ok ? parsed.value : null).toEqual({
      kind: 'trade-error-body',
      code: 8,
      message: 'Unauthorized',
    });
  });
});
