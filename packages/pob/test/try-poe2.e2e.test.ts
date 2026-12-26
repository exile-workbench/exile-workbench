// @layer e2e. S41 AC2, AC3: every PoE2 case of the corpus in a caller's words, from the names to the row, on the real PoB.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { sharedPobs } from './pob.testkit.ts';
import { compareCorpusCases } from './try-cases.testkit.ts';

const GAME_MS = loadScaledMs(240_000);
const shared = sharedPobs();

describe('the PoE2 cases', () => {
  it(
    'move exactly what the corpus says',
    async () => {
      await shared.withPob(async (pob) => {
        expect(await compareCorpusCases(pob, 'pob2')).toEqual({
          asked: {
            ...{ 'empty-slot': 7, 'equip-text': 2, anoint: 3, rune: 3, gem: 3 },
            ...{ 'remove-passive': 4, 'add-passive': 5 },
            ...{ config: 5, 'main-skill': 3, flask: 2, stage: 2, sets: 2 },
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
