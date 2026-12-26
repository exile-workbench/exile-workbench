// @layer unit. S28 R4, AC5: a PoE1 repricer's run is background to the learner (D-S28P-9).
import { PRICE_RUN_VERSION } from '@exile-workbench/contracts';
import type { UnconsumedRun } from '@exile-workbench/store';
import { describe, expect, it } from 'vitest';
import { parseRun } from './parse-run.ts';

const rowOf = (origin: string): UnconsumedRun => ({
  id: 7,
  ts: 1_796_000_000_000,
  league: 'Mercenaries',
  category: 'ring',
  origin,
  answerV: PRICE_RUN_VERSION,
  rungs: '[]',
});

describe('background origins', () => {
  it('a run of origin market-watch-poe1 is read as a background run', () => {
    const skipped = {
      kind: 'consume',
      entry: { checkId: 7, kind: 'skipped', detail: 'background' },
    };
    expect(parseRun(rowOf('market-watch-poe1'))).toEqual(skipped);
    expect(parseRun(rowOf('market-watch'))).toEqual(skipped);
    expect(parseRun(rowOf('overlay')).kind).toBe('learn');
  });
});
