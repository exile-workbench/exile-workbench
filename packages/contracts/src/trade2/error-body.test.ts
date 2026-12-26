// @layer unit. S1 R5 / AC5: a trade error body is recognised before the success schema, and its code and message are read as the old parser did.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { runCase } from '../../fixtures/mutate.ts';
import { tradeErrorBodyCase } from '../../fixtures/trade2-search.cases.ts';
import { parseJsonText } from '../json.ts';
import { parseTradeErrorBody } from './error-body.ts';
import { parseTrade2Search } from './search.ts';

const json = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`not JSON: ${parsed.error}`);
  }
  return parsed.value;
};

// A recording is a wrapper: its `body` member is the answer as JSON text.
const recording = (name: string): { readonly status: unknown; readonly body: string } => {
  const wrapper = json(readFixture(`packages/contracts/fixtures/trade2/${name}.json`));
  if (typeof wrapper !== 'object' || wrapper === null || !('body' in wrapper)) {
    throw new Error(`${name} has no body`);
  }
  const { body } = wrapper;
  if (typeof body !== 'string') {
    throw new Error(`${name} body is not text`);
  }
  return { status: 'status' in wrapper ? wrapper.status : undefined, body };
};

describe('error body', () => {
  it('r6 and the 400 bogus search yield code 2 at any HTTP status, a non-integer code gives code null and the stringified error, and an error of null or a string parses as an empty search answer', () => {
    const r6 = recording('r6');
    const bogus = recording('f/search-bogus34f');
    expect([r6.status, bogus.status]).toEqual([400, 400]);

    expect(parseTrade2Search(json(r6.body))).toEqual({
      ok: true,
      value: { kind: 'trade-error-body', code: 2, message: 'Invalid query' },
    });
    expect(parseTrade2Search(json(bogus.body))).toEqual({
      ok: true,
      value: { kind: 'trade-error-body', code: 2, message: 'Unknown status type' },
    });

    expect(parseTrade2Search({ error: { code: 'x' } })).toEqual({
      ok: true,
      value: { kind: 'trade-error-body', code: null, message: '{"code":"x"}' },
    });
    expect(parseTrade2Search({ error: { code: 2.5, message: 7 } })).toEqual({
      ok: true,
      value: { kind: 'trade-error-body', code: null, message: '{"code":2.5,"message":7}' },
    });

    expect(parseTrade2Search({ error: 'x', id: 'Q', result: [] })).toEqual({
      ok: true,
      value: { error: 'x', id: 'Q', result: [], total: null },
    });
    expect(parseTrade2Search({ error: null, id: 'Q', result: [] })).toEqual({
      ok: true,
      value: { error: null, id: 'Q', result: [], total: null },
    });
  });

  it('a value with no error object is refused at error', () => {
    expect(parseTradeErrorBody({ id: 'Q', result: [] })).toMatchObject({
      ok: false,
      error: { kind: 'contract', schema: 'TradeErrorBody', issues: [{ path: ['error'] }] },
    });
  });

  it('the TradeErrorBody case: both recordings parse and every mutation fails at its path', () => {
    const rows = runCase(tradeErrorBodyCase);
    expect(rows.filter((row) => !row.passed)).toEqual([]);
    expect(rows).toHaveLength(6);
  });
});
