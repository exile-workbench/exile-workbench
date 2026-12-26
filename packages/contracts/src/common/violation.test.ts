// @layer unit. S1 R1: a violation names each offending member by its own JSON path, an unknown member included, and keeps at most 20 issues.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_VIOLATION_ISSUES, violationFromIssues } from './violation.ts';

const issuesOf = (schema: z.ZodType, value: unknown): z.core.$ZodIssue[] => {
  const parsed = schema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues;
};

describe('violationFromIssues', () => {
  it('splits an unrecognized_keys issue into one issue per key at its own path, then keeps the first 20', () => {
    const schema = z.strictObject({ inner: z.strictObject({ a: z.number() }) });
    const violation = violationFromIssues(
      'S',
      issuesOf(schema, { inner: { a: 1, x: 1, y: 2 }, top: 0 }),
    );
    expect(violation.issues.map((issue) => issue.path)).toEqual([
      ['inner', 'x'],
      ['inner', 'y'],
      ['top'],
    ]);
    expect(violation.issues[0]?.message).toContain('"x"');

    const many = Object.fromEntries(
      Array.from({ length: MAX_VIOLATION_ISSUES + 5 }, (_, i) => [`k${String(i)}`, i]),
    );
    const cut = violationFromIssues('S', issuesOf(z.strictObject({}), many));
    expect(cut.issues).toHaveLength(MAX_VIOLATION_ISSUES);
    expect(cut.issues.at(-1)?.path).toEqual([`k${String(MAX_VIOLATION_ISSUES - 1)}`]);
  });
});
