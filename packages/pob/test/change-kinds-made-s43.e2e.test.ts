// @layer e2e. The kinds that carry a state over: a build `change` made in the caller's words, loaded by a fresh engine, reads what `try` said. The engine's own side of them stands in change-kinds-s43.e2e.test.ts and compare-tree.e2e.test.ts.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { Vendor } from './corpus.testkit.ts';
import { compareMade, on, type MadeCase } from './made-kinds.testkit.ts';

const GAME_MS = loadScaledMs(90_000);

// Each kind has a state of its own, so one that moves nothing is seen.
const CASES = {
  pob2: [
    { ...on('p2-made-two-sets'), treeOf: 'p2-made-stages' },
    on('p2-made-two-sets', { kind: 'skill-group', gems: [{ name: 'Fireball' }], weapon_sets: [1] }),
    on('p2-made-two-sets', { kind: 'weapon-sets', skill: '#3.1', sets: [2] }),
    on(
      'p2-made-two-sets',
      { kind: 'main-skill', skill: '#2.1' },
      { kind: 'weapon-sets', skill: 'all', sets: [2] },
    ),
    on('p2-made-two-sets', { kind: 'skill-choices', skill: '#1.1', part: 'Beam' }),
    on('p2-made-two-sets', {
      ...{ kind: 'custom-mods', title: 'a "b" & <c>', text: '10% increased maximum Life' },
    }),
  ],
  // PoE1 has no weapon sets.
  pob1: [
    { ...on('p1-vortex'), treeOf: 'p1-ci-winter-orb' },
    on('p1-cospri-coc', { kind: 'skill-group', gems: [{ name: 'Determination' }] }),
    on('p1-cospri-coc', { kind: 'skill-choices', skill: '#1.1', on: false }),
    on('p1-cospri-coc', {
      ...{ kind: 'custom-mods', title: 'a "b" & <c>', text: '10% increased maximum Life' },
    }),
  ],
} as const satisfies Readonly<Record<Vendor, readonly MadeCase[]>>;

describe('a build made by each kind of S43', () => {
  it.each(['pob2', 'pob1'] as const)(
    'reads the numbers of try in a fresh engine, %s',
    async (vendor) => {
      expect(await compareMade(vendor, CASES[vendor])).toEqual({ still: [], wrong: [] });
    },
    GAME_MS,
  );
});
