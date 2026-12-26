// @layer unit. sourceLiterals reads cooked literal texts, joins `+` chains and survives a regex literal holding a backtick.
import { describe, expect, it } from 'vitest';
import { sourceLiterals, type LiteralText, type SourceLiterals } from './source-literals.ts';

const textsOf = (src: string): readonly string[] =>
  sourceLiterals(src).texts.map((literal: LiteralText) => literal.text);

describe('sourceLiterals', () => {
  it('decodes escapes, joins a + chain with a call as x and a ternary as its first branch, and turns a hole into x', () => {
    expect(textsOf("const a = '\\u0075pdate t';")).toEqual(['update t']);
    expect(textsOf("const b = 'update ' + f(1, 2) + ' set';")).toEqual(['update  x  set']);
    expect(textsOf("const c = 'update t ' + (ok ? 'set a' : 'set b');")).toEqual([
      'update t set a',
      'set b',
    ]);
    expect(textsOf('const d = `update ${t} set`;')).toEqual(['update  x  set']);
  });

  it('reads the literals after a regex literal holding a backtick and a quote, and lists identifiers but no comment text', () => {
    const read: SourceLiterals = sourceLiterals(
      "if (ok) /`'/.test(s);\nconst e = `delete from t`; // deleteFrom\ndb.updateTable('t');",
    );
    expect(read.texts.map((literal) => literal.text)).toEqual(['delete from t', 't']);
    expect(read.identifiers.map((identifier) => identifier.name)).toContain('updateTable');
    expect(read.identifiers.map((identifier) => identifier.name)).not.toContain('deleteFrom');
  });
});
