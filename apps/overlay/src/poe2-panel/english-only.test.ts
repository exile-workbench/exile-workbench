// @layer unit. S6 R8, AC8: any stored language other than en loads as en with realm pc-ggg and the default trade site.
import { describe, expect, it } from 'vitest';
import { normalizeLanguage } from './english-only.ts';

describe('english only', () => {
  it('a stored language de loads as en with realm pc-ggg and the default trade site', () => {
    const stored = {
      language: 'de',
      realm: 'pc-garena',
      preferredTradeSite: 'www',
      fontSize: 16,
    };

    expect(normalizeLanguage(stored)).toEqual({
      language: 'en',
      realm: 'pc-ggg',
      preferredTradeSite: 'default',
      fontSize: 16,
    });
  });

  it('an en config is kept as it is', () => {
    const stored = { language: 'en', realm: 'pc-ggg', preferredTradeSite: 'www' };

    expect(normalizeLanguage(stored)).toBe(stored);
  });
});
