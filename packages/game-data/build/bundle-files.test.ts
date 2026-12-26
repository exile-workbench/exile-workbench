// @layer unit. S7 R17a, S6 R14: a bundle's text as ASCII keeps its meaning, and the two places an escape would change it are refused.
import { parseJsonText } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { asciiText } from './bundle-files.ts';

describe('asciiText', () => {
  it('a string, a template, a regular expression and a pair of surrogates get their escapes', () => {
    const code = "['ö', `…`, /^（$/, /^[😀]$/u, 'a\\\\é'] // Ж";
    expect(asciiText(code, 'a.mjs')).toBe(
      "['\\u00f6', `\\u2026`, /^\\uff08$/, /^[\\ud83d\\ude00]$/u, 'a\\\\\\u00e9'] // \\u0416",
    );
  });

  it('a JSON text reads as the same data, and a text that is ASCII stays as it is', () => {
    const json = '{"name":"Maelström Staff"}\n';
    expect(parseJsonText(asciiText(json, 'items.ndjson'))).toEqual({
      ok: true,
      value: { name: 'Maelström Staff' },
    });
    expect(asciiText('const a = "\\u00e9";\n', 'a.mjs')).toBe('const a = "\\u00e9";\n');
  });

  it('a character after a lone backslash and one in a raw template are refused, naming the file', () => {
    expect(() => asciiText("'\\é'", 'a.mjs')).toThrow('a.mjs: a backslash stands before');
    expect(() => asciiText('String.raw`é`', 'b.mjs')).toThrow('b.mjs: a raw template holds');
  });
});
