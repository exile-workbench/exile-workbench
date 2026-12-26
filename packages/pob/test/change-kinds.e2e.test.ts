// @layer e2e. A build made by `change` of each kind and loaded by a fresh engine reads what `try` said of the same change, in PoE2. PoE1 stands in change-kinds-poe1.e2e.test.ts, the kinds that carry a state over in change-kinds-made-s43.e2e.test.ts.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { compareMade, on, ring } from './made-kinds.testkit.ts';

const GAME_MS = loadScaledMs(120_000);

const CASES = [
  // The body armour has rolled lines: PoB's own save gives them to other lines once a rune stands before them.
  on('p2-flameblast', {
    ...{ kind: 'rune', slot: 'Body Armour', socket: 1, rune: 'Soul Core of Zalatl' },
  }),
  on(
    'p2-flameblast',
    { kind: 'item', slot: 'Ring 1', text: ring('Iron Ring') },
    { kind: 'anoint', notable: 'Exposed to the Inferno' },
    { kind: 'passive', add: 1823, attribute: 'int' },
    { kind: 'gem', skill: '#1.1', replace: 'Considered Casting', with: 'Rapid Casting II' },
  ),
  on(
    'p2-flameblast',
    { kind: 'empty', slot: 'Weapon 1' },
    { kind: 'passive', remove: 39_884 },
    { kind: 'gem', skill: '#1.1', remove: "Dialla's Desire" },
  ),
  on('p2-made-two-sets', { kind: 'gem', skill: '#1.1', add: 'Elemental Armament I' }),
  on(
    'p2-made-stages',
    { kind: 'flask', slot: 'Charm 1', on: false },
    { kind: 'config', option: 'enemyIsBoss', value: 'Uber' },
    { kind: 'main-skill', skill: 'Ice Shot' },
  ),
  on('p2-made-stages', { kind: 'stage', title: 'Campaign' }),
  on('p2-made-stages', { kind: 'sets', items: 'Endgame' }),
] as const;

describe('a build made by each kind', () => {
  it(
    'reads the numbers of try in a fresh engine, a rune beside a rolled line included',
    async () => {
      expect(await compareMade('pob2', CASES)).toEqual({ still: [], wrong: [] });
    },
    GAME_MS,
  );
});
