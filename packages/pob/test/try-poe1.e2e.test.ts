// @layer e2e. S41 AC2, AC4: every PoE1 case of the corpus in a caller's words, from the names to the row, on the real PoB.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { sharedPobs } from './pob.testkit.ts';
import { compareCorpusCases } from './try-cases.testkit.ts';

const GAME_MS = loadScaledMs(240_000);
const shared = sharedPobs();

describe('the PoE1 cases', () => {
  it(
    'move exactly what the corpus says',
    async () => {
      await shared.withPob(async (pob) => {
        expect(await compareCorpusCases(pob, 'pob1')).toEqual({
          asked: {
            ...{ 'empty-slot': 24, 'equip-text': 2, anoint: 1, gem: 4 },
            ...{ 'remove-passive': 9, 'add-passive': 3, mastery: 2, tattoo: 1 },
            ...{ config: 5, 'main-skill': 6, stage: 5 },
          },
          // S43 has the kind `custom-mods`, S40 the refusal of a file.
          leftOut: { 'custom-mods': 2, refused: 3 },
          wrong: [],
          enginesRefused: [],
          lastDeath: null,
        });
      });
    },
    GAME_MS,
  );
});
