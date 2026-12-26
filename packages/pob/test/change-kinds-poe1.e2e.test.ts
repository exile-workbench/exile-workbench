// @layer e2e. S41 AC5, R35: a build made by `change` of each kind and loaded by a fresh engine reads what `try` said of the same change, in PoE1.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { compareMade, on, ring } from './made-kinds.testkit.ts';

const GAME_MS = loadScaledMs(120_000);

const ONE_BUILD = [
  on(
    'p1-vortex',
    { kind: 'item', slot: 'Ring 1', text: ring('Coral Ring') },
    { kind: 'passive', add: 10_115 },
    { kind: 'gem', skill: '#5.1', replace: 'Controlled Destruction', with: 'Bonechill' },
    { kind: 'flask', slot: 'Flask 3', on: false },
    { kind: 'config', option: 'enemyIsBoss', value: 'Uber' },
  ),
  on(
    'p1-vortex',
    { kind: 'empty', slot: 'Body Armour' },
    { kind: 'anoint', notable: 19_144 },
    { kind: 'passive', remove: 46_408 },
    { kind: 'gem', skill: '#5.1', set: 'Hypothermia', level: 1 },
    { kind: 'main-skill', skill: 'Cold Snap' },
  ),
] as const;

const TREES_AND_STAGES = [
  on(
    'p1-spectre',
    { kind: 'passive', add: 12_125, effect: 47_642 },
    { kind: 'passive', add: 15_405, tattoo: 'Tattoo of the Ngamahu Firewalker' },
    { kind: 'empty', slot: 'Jewel 36931' },
  ),
  on('p1-rf-stages', { kind: 'stage', title: 'Lvl 61-80 {4}' }),
  on('p1-toxic-rain', { kind: 'sets', tree: '#1' }),
] as const;

describe('a build made by each kind', () => {
  it(
    'reads the numbers of try in a fresh engine, an item, an anoint, a passive, a gem, a flask and a main skill of PoE1 included',
    async () => {
      expect(await compareMade('pob1', ONE_BUILD)).toEqual({ still: [], wrong: [] });
    },
    GAME_MS,
  );

  it(
    'reads the numbers of try in a fresh engine, a mastery and a tattoo of PoE1 included',
    async () => {
      expect(await compareMade('pob1', TREES_AND_STAGES)).toEqual({ still: [], wrong: [] });
    },
    GAME_MS,
  );
});
