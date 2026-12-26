// @layer unit. S1 R1: parseWith and parseJson return a Result, never throw, name the schema and keep at most 20 issues with JSON paths.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson, parseWith } from './parse.ts';
import { MAX_VIOLATION_ISSUES } from './violation.ts';

type Pair = { readonly a: number; readonly b: readonly string[] };

const PairSchema: z.ZodType<Pair> = z.strictObject({ a: z.int(), b: z.array(z.string()) });

describe('parseWith', () => {
  it('a valid value comes back as ok with the parsed value', () => {
    expect(parseWith(PairSchema, 'Pair', { a: 1, b: ['x'] })).toEqual({
      ok: true,
      value: { a: 1, b: ['x'] },
    });
  });

  it('a bad member is a contract violation naming the schema and the JSON path', () => {
    const result = parseWith(PairSchema, 'Pair', { a: 1, b: ['x', 2] });
    expect(result.ok).toBe(false);
    const error = result.ok ? null : result.error;
    expect(error?.kind).toBe('contract');
    expect(error?.schema).toBe('Pair');
    expect(error?.issues.map((issue) => issue.path)).toEqual([['b', 1]]);
    expect(error?.issues[0]?.message).not.toBe('');
  });

  it('undefined, a number, an array and a string are violations, not throws', () => {
    for (const raw of [undefined, 7, [], 'text']) {
      const result = parseWith(PairSchema, 'Pair', raw);
      expect(result.ok ? null : result.error.kind).toBe('contract');
    }
  });

  it('keeps the first 20 of 30 issues', () => {
    const result = parseWith(
      z.array(z.string()),
      'Strings',
      Array.from({ length: 30 }, (_, i) => i),
    );
    expect(result.ok).toBe(false);
    const issues = result.ok ? [] : result.error.issues;
    expect(issues).toHaveLength(MAX_VIOLATION_ISSUES);
    expect(issues.map((issue) => issue.path)).toEqual(Array.from({ length: 20 }, (_, i) => [i]));
  });

  it('a symbol key in a path is reported by its description', () => {
    const key = Symbol('secret-key');
    const schema = z.custom<unknown>().superRefine((_value, ctx) => {
      ctx.addIssue({ code: 'custom', message: 'symbol member', path: ['outer', key] });
    });
    const result = parseWith(schema, 'Symbolic', {});
    expect(result.ok ? null : result.error.issues).toEqual([
      { path: ['outer', 'secret-key'], message: 'symbol member' },
    ]);
  });
});

describe('parseJson', () => {
  it('valid JSON text parses through the schema', () => {
    expect(parseJson('{"a":2,"b":[]}', PairSchema, 'Pair')).toEqual({
      ok: true,
      value: { a: 2, b: [] },
    });
  });

  it('a syntax error is a violation with one issue at the root path', () => {
    const result = parseJson('{"a":', PairSchema, 'Pair');
    expect(result.ok).toBe(false);
    expect(result.ok ? null : result.error.schema).toBe('Pair');
    expect(result.ok ? null : result.error.issues.map((issue) => issue.path)).toEqual([[]]);
  });

  it('valid JSON of the wrong shape is a violation at the member path', () => {
    const result = parseJson('{"a":"1","b":[]}', PairSchema, 'Pair');
    expect(result.ok ? null : result.error.issues.map((issue) => issue.path)).toEqual([['a']]);
  });
});
