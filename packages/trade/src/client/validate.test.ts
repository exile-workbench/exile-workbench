// @layer unit. Input validation before any grant (S3 R6, R7): AC6 the securable rule, AC7 every invalid input named by its field.
import { describe, expect, it } from 'vitest';
import {
  validateAccountName,
  validateExchangeBody,
  validateLeague,
  validateListingIds,
  validateQueryId,
  validateSearchBody,
} from './validate.ts';
import type { Refused } from './types.ts';

const HEX64 = 'cddf277f754c56b885e00bb9e575221af177a81ebbacfb6bd8448c74372f5fae';
const MAX_BODY_BYTES = 1_048_576;

const searchBody = (option: string): string =>
  `{"query":{"status":{"option":"${option}"},"type":"Jade Tiara"},"sort":{"price":"asc"}}`;

// A securable object body padded with a string member to exactly `bytes` UTF-8 bytes.
const paddedBody = (bytes: number): string => {
  const head = '{"query":{"status":{"option":"securable"}},"pad":"';
  const tail = '"}';
  return head + 'x'.repeat(bytes - head.length - tail.length) + tail;
};

type Outcome = { readonly ok: true } | { readonly ok: false; readonly error: Refused };

// `kind/reason/retryAfterMs/field` of a refusal, the field being the detail up to its first colon.
const refusal = (result: Outcome): string =>
  result.ok
    ? 'ok'
    : [
        result.error.kind,
        result.error.reason,
        String(result.error.retryAfterMs),
        result.error.detail.split(': ')[0],
      ].join('/');

const invalid = (field: string): string => `refused/invalid-input/null/${field}`;

const notSecurable = {
  ok: false,
  error: {
    kind: 'refused',
    reason: 'not-securable',
    retryAfterMs: null,
    detail: 'body: query.status.option is not securable',
  },
} as const;

describe('validate', () => {
  it('a status option of any, available, online, Securable or absent is not-securable and securable passes', () => {
    for (const option of ['any', 'available', 'online', 'Securable']) {
      expect(validateSearchBody(searchBody(option))).toEqual(notSecurable);
      expect(validateExchangeBody(searchBody(option))).toEqual(notSecurable);
    }
    expect(validateSearchBody('{"query":{"type":"Jade Tiara"}}')).toEqual(notSecurable);
    expect(validateSearchBody('{"query":{"status":{}}}')).toEqual(notSecurable);
    expect(validateSearchBody('{"query":{"status":{"option":["securable"]}}}')).toEqual(
      notSecurable,
    );
    expect(validateSearchBody('{}')).toEqual(notSecurable);

    // The text passes through byte for byte (R5), whitespace and escapes kept.
    const text = ' {\n "query" : {"status": {"option": "secur\\u0061ble"}}, "x": "\\u00e9"} ';
    expect(validateSearchBody(text)).toEqual({ ok: true, value: text });
    expect(validateExchangeBody(searchBody('securable'))).toEqual({
      ok: true,
      value: searchBody('securable'),
    });
  });

  it('an empty, dot, slash, backslash, percent or control-character league, a 129-character or comma id, an empty queryId, a 1048577-byte body, an array body and a duplicate key are invalid-input naming the field', () => {
    for (const league of [
      '',
      '.',
      '..',
      'a/b',
      'a\\b',
      '%2e%2e',
      'Forbidden%20Rites',
      'a\u0000b',
      'a\u0007b',
      'a\nb',
      'a\u007fb',
      'a\u0085b',
      'x'.repeat(101),
    ]) {
      expect(refusal(validateLeague(league))).toEqual(invalid('league'));
    }

    expect(refusal(validateListingIds([HEX64, 'a'.repeat(129)]))).toEqual(invalid('ids[1]'));
    expect(refusal(validateListingIds(['a,b']))).toEqual(invalid('ids[0]'));
    expect(refusal(validateListingIds(['']))).toEqual(invalid('ids[0]'));

    expect(refusal(validateQueryId(''))).toEqual(invalid('queryId'));
    expect(refusal(validateQueryId('ab\r\ncd'))).toEqual(invalid('queryId'));
    expect(refusal(validateQueryId('q'.repeat(4097)))).toEqual(invalid('queryId'));

    expect(paddedBody(MAX_BODY_BYTES + 1)).toHaveLength(MAX_BODY_BYTES + 1);
    expect(refusal(validateSearchBody(paddedBody(MAX_BODY_BYTES + 1)))).toEqual(invalid('body'));
    // Bytes, not characters: 'é' is two UTF-8 bytes.
    const twoByte = paddedBody(MAX_BODY_BYTES).replace('"pad":"x', '"pad":"é');
    expect(refusal(validateSearchBody(twoByte))).toEqual(invalid('body'));

    for (const body of [
      '[]',
      '[{"query":{"status":{"option":"securable"}}}]',
      '"x"',
      '1',
      'null',
    ]) {
      expect(refusal(validateSearchBody(body))).toEqual(invalid('body'));
    }
    expect(refusal(validateSearchBody('{"query":'))).toEqual(invalid('body'));
    expect(refusal(validateSearchBody(''))).toEqual(invalid('body'));

    const duplicate = '{"query":{"status":{"option":"securable"},"status":{"option":"any"}}}';
    expect(refusal(validateSearchBody(duplicate))).toEqual(invalid('body'));
    expect(refusal(validateExchangeBody(duplicate))).toEqual(invalid('body'));
    // The same key spelled through an escape is the same key once parsed.
    expect(
      refusal(
        validateSearchBody(
          '{"query":{"status":{"option":"securable"},"st\\u0061tus":{"option":"any"}}}',
        ),
      ),
    ).toEqual(invalid('body'));
    // A duplicate in an object inside an array, and at the top level.
    expect(
      refusal(
        validateSearchBody(
          '{"query":{"status":{"option":"securable"},"stats":[{"type":"and","type":"or"}]}}',
        ),
      ),
    ).toEqual(invalid('body'));
    expect(
      refusal(
        validateSearchBody('{"query":{"status":{"option":"securable"}},"sort":{},"sort":{}}'),
      ),
    ).toEqual(invalid('body'));
  });

  it('accepts bounds-valid inputs unchanged and keeps equal keys in sibling objects', () => {
    expect(validateLeague('Forbidden Rites')).toEqual({ ok: true, value: 'Forbidden Rites' });
    expect(validateLeague('x'.repeat(100)).ok).toBe(true);
    expect(validateQueryId('lZvJ2oBc5')).toEqual({ ok: true, value: 'lZvJ2oBc5' });
    expect(validateListingIds([HEX64, 'a'.repeat(128)])).toEqual({
      ok: true,
      value: [HEX64, 'a'.repeat(128)],
    });
    expect(validateListingIds([])).toEqual({ ok: true, value: [] });

    const max = paddedBody(MAX_BODY_BYTES);
    expect(validateSearchBody(max)).toEqual({ ok: true, value: max });

    const siblings =
      '{"query":{"status":{"option":"securable"},"stats":[{"type":"and","filters":[]},{"type":"and","filters":[]}]},' +
      '"sort":{"price":"asc"},"note":"\\"status\\": \\"status\\""}';
    expect(validateSearchBody(siblings)).toEqual({ ok: true, value: siblings });
  });

  it('a body with a lone surrogate is invalid-input naming the body', () => {
    const lone = '{"query":{"status":{"option":"securable"},"name":"\uD800"}}';
    expect(refusal(validateSearchBody(lone))).toBe('refused/invalid-input/null/body');
  });
});

describe('validateAccountName', () => {
  it('1 and 64 characters pass, 0 and 65 characters, a control character and leading or trailing white space refuse naming account', () => {
    expect(validateAccountName('a')).toEqual({ ok: true, value: 'a' });
    expect(validateAccountName('b'.repeat(64))).toEqual({ ok: true, value: 'b'.repeat(64) });
    for (const account of [
      '',
      'b'.repeat(65),
      'Name\u0007#1',
      'Na\u007fme',
      ' Name#1',
      'Name#1\t',
    ]) {
      expect(refusal(validateAccountName(account)), JSON.stringify(account)).toBe(
        invalid('account'),
      );
    }
  });
});
