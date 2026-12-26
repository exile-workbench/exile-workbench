// @layer e2e. S40 R1b, AC57: an engine keeps the machine code of PoB from request to request, on the real PoB of both games.
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import {
  expectedOutputs,
  measuredOf,
  outputDifferences,
  withEngine,
  xmlOf,
} from './corpus.testkit.ts';

const KEEP_MS = loadScaledMs(120_000);
const WATCH = join(import.meta.dirname, 'dropped-code.lua');
const BUILDS = {
  pob1: ['p1-vortex', 'p1-toxic-rain'],
  pob2: ['p2-made-two-sets', 'p2-flameblast'],
} as const;

describe('the machine code of an engine', () => {
  it.each(['pob1', 'pob2'] as const)(
    'stays over four requests, and each answers the corpus numbers: %s',
    async (vendor) => {
      await withEngine(
        vendor,
        async (ask) => {
          for (const corpus of [...BUILDS[vendor], ...BUILDS[vendor]]) {
            const { outputs } = measuredOf(
              await ask({ op: 'measure', xml: xmlOf(corpus), changes: [] }),
            );
            expect(outputDifferences(expectedOutputs(corpus), outputs), corpus).toEqual([]);
          }
        },
        [WATCH],
      );
    },
    KEEP_MS,
  );
});
