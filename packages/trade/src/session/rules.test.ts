// @layer unit. R4's session value rule: the one definition the client and the session route use.
import { describe, expect, it } from 'vitest';
import { sessionValueProblem } from './rules.ts';

describe('session rules', () => {
  it('accepts printable ASCII 0x21-0x7E without a semicolon', () => {
    expect(sessionValueProblem('abc123DEF')).toBeNull();
    expect(sessionValueProblem('!~')).toBeNull();
  });

  it('names empty, character and semicolon', () => {
    expect(sessionValueProblem('')).toBe('empty');
    expect(sessionValueProblem('ab;c')).toBe('semicolon');
    expect(sessionValueProblem('ab c')).toBe('character');
    expect(sessionValueProblem('ab\r\nX-Evil: 1')).toBe('character');
    expect(sessionValueProblem('ab\u007f')).toBe('character');
    expect(sessionValueProblem('abé')).toBe('character');
  });
});
