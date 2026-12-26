// @layer unit. S6 R6: the one currency-name map, an id it does not know answers the id itself.
import { describe, expect, it } from 'vitest';
import { currencyName } from './names.ts';

describe('currency name', () => {
  it('names the PoE2 ids EE2 passes, in any case', () => {
    expect(currencyName('div')).toBe('Divine Orb');
    expect(currencyName('divine')).toBe('Divine Orb');
    expect(currencyName('exa')).toBe('Exalted Orb');
    expect(currencyName('exalted')).toBe('Exalted Orb');
    expect(currencyName('chaos')).toBe('Chaos Orb');
    expect(currencyName('annul')).toBe('Orb of Annulment');
    expect(currencyName('Divine')).toBe('Divine Orb');
  });

  it('an unknown id answers the id itself, never an empty title', () => {
    expect(currencyName('foo-bar')).toBe('foo-bar');
    expect(currencyName('toString')).toBe('toString');
  });
});
