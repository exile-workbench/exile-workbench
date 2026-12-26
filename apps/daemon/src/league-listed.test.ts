// @layer unit. S16 R46, AC48 (amendment of 09.12.2026): a worker stands down only while its game's league is known not listed.
import type { LeagueWatch } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { unlessUnlisted } from './league-listed.ts';

const watch = (listed: boolean | null): LeagueWatch => ({
  configured: 'Forbidden Rites',
  list: listed === null ? 'unknown' : 'known',
  listed,
  offered: null,
  dismissed: false,
  readAtMs: null,
  unknownSinceMs: null,
  error: null,
});

describe('unlessUnlisted', () => {
  it('stands the game down only on listed false; unknown, listed, another game or no settings module keep it on', () => {
    const peersOf = (poe2: boolean | null) => ({
      leagues: () => ({ poe1: watch(true), poe2: watch(poe2) }),
    });
    const on = () => true;

    expect(unlessUnlisted(peersOf(false), 'poe2', on)()).toBe(false);
    expect(unlessUnlisted(peersOf(false), 'poe1', on)()).toBe(true);
    expect(unlessUnlisted(peersOf(null), 'poe2', on)()).toBe(true);
    expect(unlessUnlisted(peersOf(true), 'poe2', on)()).toBe(true);
    expect(unlessUnlisted({}, 'poe2', on)()).toBe(true);
    expect(unlessUnlisted(peersOf(true), 'poe2', () => false)()).toBe(false);
  });
});
