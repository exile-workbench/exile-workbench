// @layer unit. S31 AC1, R1: the header's league text per game, the PoE2 text as today.
import { describe, expect, it } from 'vitest';
import { headerLeague } from './header-league.ts';

describe('header league', () => {
  it('config poe1League Mercenaries and poe2League Rise of the Abyssal read Mercenaries under poe1 and Rise of the Abyssal under poe2, poe1League empty reads no PoE1 league, and poe2League empty reads no PoE2 league as today', () => {
    const config = { poe1League: 'Mercenaries', poe2League: 'Rise of the Abyssal' };
    expect(headerLeague('poe1', config)).toBe('Mercenaries');
    expect(headerLeague('poe2', config)).toBe('Rise of the Abyssal');
    expect(headerLeague('poe1', { ...config, poe1League: '' })).toBe('no PoE1 league');
    expect(headerLeague('poe1', { poe2League: 'Standard' })).toBe('no PoE1 league');
    expect(headerLeague('poe2', { ...config, poe2League: '' })).toBe('no PoE2 league');
  });
});
