// @layer unit. S16 R44 (review W2): the POESESSID's form and the pasted prefix.
import { describe, expect, it } from 'vitest';
import { isSessionIdForm, sessionIdOf } from './session-id.ts';

const ID = '0123456789abcdefABCDEF0123456789';

describe('session id', () => {
  it('takes off whitespace and a leading POESESSID=, nothing else', () => {
    expect(sessionIdOf(`  POESESSID=${ID} `)).toBe(ID);
    expect(sessionIdOf(`poesessid=${ID}`)).toBe(ID);
    expect(sessionIdOf(ID)).toBe(ID);
  });

  it('accepts 32 hexadecimal characters only', () => {
    expect(isSessionIdForm(ID)).toBe(true);
    expect(isSessionIdForm(ID.slice(1))).toBe(false);
    expect(isSessionIdForm(`${ID}0`)).toBe(false);
    expect(isSessionIdForm(`${ID.slice(1)}g`)).toBe(false);
    expect(isSessionIdForm(`POESESSID=${ID}`)).toBe(false);
  });
});
