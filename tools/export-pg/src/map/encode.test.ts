// @layer unit. S11 R5, AC6: each old type encodes into the line's JSON value.
import { describe, expect, it } from 'vitest';
import { encodeValue } from './encode.ts';

describe('encode', () => {
  it('2^53 + 1 as bigint, NaN as float8, 12.50 as numeric, a jsonb value, a text array, a boolean and NULL encode as the decimal string, "NaN", "12.50", the server text, a JSON array, true and null, and bigStrings counts 1', () => {
    const cases = [
      encodeValue('int8', 0, '9007199254740993'),
      encodeValue('float8', 0, Number.NaN),
      encodeValue('numeric', 0, '12.50'),
      encodeValue('jsonb', 0, '{"a": [1, 2]}'),
      encodeValue('_text', 1, ['x', 'y']),
      encodeValue('bool', 0, true),
      encodeValue('text', 0, null),
    ];
    expect(cases.map((c) => c.value)).toStrictEqual([
      '9007199254740993',
      'NaN',
      '12.50',
      '{"a": [1, 2]}',
      ['x', 'y'],
      true,
      null,
    ]);
    expect(cases.filter((c) => c.bigString)).toHaveLength(1);
    expect(encodeValue('int8', 0, '9007199254740991')).toStrictEqual({
      value: 9_007_199_254_740_991,
      bigString: false,
    });
    expect(encodeValue('int8', 0, '-9007199254740993').value).toBe('-9007199254740993');
    expect(encodeValue('int4', 0, 42).value).toBe(42);
    expect(encodeValue('float4', 0, Number.POSITIVE_INFINITY).value).toBe('Infinity');
    expect(encodeValue('float8', 0, Number.NEGATIVE_INFINITY).value).toBe('-Infinity');
    expect(encodeValue('_int8', 1, ['1', '9007199254740993'])).toStrictEqual({
      value: [1, '9007199254740993'],
      bigString: true,
    });
    expect(encodeValue('bytea', 0, { sha256: 'ab', bytes: 3 }).value).toStrictEqual({
      sha256: 'ab',
      bytes: 3,
    });
    expect(() => encodeValue('timestamptz', 0, 'x')).toThrow(/timestamptz/u);
  });
});
