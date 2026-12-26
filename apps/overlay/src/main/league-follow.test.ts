// @layer unit. S16 R43, AC46 (amendment of 09.12.2026): the renderer's league list filtered to the daemon's league.
import { describe, expect, it } from 'vitest';
import { configuredLeagueOf, followLeague } from './league-follow.ts';

const entry = (id: string) => ({ id, realm: 'poe2', text: id });
const RELEASE = JSON.stringify({
  result: [
    entry('Conquerors of Wraeclast'),
    entry('HC Conquerors of Wraeclast'),
    entry('Standard'),
    entry('Hardcore'),
  ],
});
// The site's PoE2 list on 09.12.2026 (apps/daemon/src/modules/settings/fixtures/trade2-leagues-2026-12-09.json).
const ENDED = JSON.stringify({ result: [entry('Standard'), entry('Hardcore')] });

describe('followLeague', () => {
  it('PoE2: the configured and listed league is the only entry left', () => {
    expect(followLeague(RELEASE, 'poe2', 'Conquerors of Wraeclast')).toBe(
      JSON.stringify({ result: [entry('Conquerors of Wraeclast')] }),
    );
  });

  it('PoE2 1.0 (S16 A15): an Early Access league with a multi-word name is the only entry left, the challenge league dropped', () => {
    const release = JSON.stringify({
      result: [
        entry('Conquerors of Wraeclast'),
        entry('HC Conquerors of Wraeclast'),
        entry('Early Access Standard'),
        entry('Early Access Hardcore'),
        entry('Standard'),
        entry('Hardcore'),
      ],
    });
    expect(followLeague(release, 'poe2', 'Early Access Standard')).toBe(
      JSON.stringify({ result: [entry('Early Access Standard')] }),
    );
    expect(followLeague(release, 'poe2', 'Standard')).toBe(
      JSON.stringify({ result: [entry('Standard')] }),
    );
  });

  it('no league configured, a league not listed, or a body that is no list: unchanged', () => {
    expect(followLeague(RELEASE, 'poe2', null)).toBe(RELEASE);
    expect(followLeague(ENDED, 'poe2', 'Forbidden Rites')).toBe(ENDED);
    expect(followLeague('{"error":{"code":1}}', 'poe2', 'Standard')).toBe('{"error":{"code":1}}');
  });

  it('PoE1: the bare list keeps only the configured league', () => {
    const list = JSON.stringify([
      { id: 'Standard', rules: [] },
      { id: 'Mercenaries', rules: [] },
    ]);
    expect(followLeague(list, 'poe1', 'Mercenaries')).toBe(
      JSON.stringify([{ id: 'Mercenaries', rules: [] }]),
    );
  });
});

describe('configuredLeagueOf', () => {
  it('reads each game from /status config, null for an empty one or a bad body', () => {
    const status = JSON.stringify({
      config: { poe2League: 'Conquerors of Wraeclast', poe1League: '' },
    });
    expect(configuredLeagueOf(status, 'poe2')).toBe('Conquerors of Wraeclast');
    expect(configuredLeagueOf(status, 'poe1')).toBeNull();
    expect(configuredLeagueOf('nope', 'poe2')).toBeNull();
  });
});
