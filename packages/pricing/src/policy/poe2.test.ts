// @layer unit. S23 AC12 (R17, R18): the PoE2 policy holds today's facts; its readers answer what is-identity.ts,
// depth.ts and build-query.ts answer (unchanged since f8a46333) for every poe2-statset case.
import { describe, expect, it } from 'vitest';
import { buildQuery } from '../query/build-query.ts';
import { depthOf } from '../rank/depth.ts';
import { isIdentity } from '../rank/is-identity.ts';
import { inputOf } from '../testing/market.ts';
import { poe2StatSet, REPLAYED_CASES } from '../testing/poe2-statset.ts';
import type { Poe2TierTable } from '../types.ts';
import { poe2Policy } from './poe2.ts';

const tableOf = (): Poe2TierTable => ({
  entries: new Map([
    ['1', [{ keys: ['ring', 'default'], weights: [100, 0] }]],
    [
      '2',
      [
        { keys: ['default'], weights: [50] },
        { keys: ['default'], weights: [0] },
      ],
    ],
  ]),
  baseTags: new Map([['Ruby Ring', ['ring']]]),
});

describe('PoE2 policy', () => {
  it('prices in exalted, needs the divine and exalted rates, reads pseudo, the oracle and weights, and carries no amulet stat', () => {
    expect(poe2Policy.game).toBe('poe2');
    expect(poe2Policy.unitCurrency).toBe('exalted');
    expect(poe2Policy.requiredRates).toEqual(['divine', 'exalted']);
    expect([poe2Policy.usesPseudo, poe2Policy.usesCountOracle, poe2Policy.usesWeights]).toEqual([
      true,
      true,
      true,
    ]);
    expect([...poe2Policy.amuletCarryHashes]).toEqual([]);
  });

  it('answers isIdentity, tierDepthOf and buildQuery as the S4 readers do for every poe2-statset case', () => {
    expect(REPLAYED_CASES.length).toBeGreaterThan(0);
    const table = tableOf();
    for (const name of REPLAYED_CASES) {
      const stats = poe2StatSet(name);
      const input = inputOf(stats);
      const depth = poe2Policy.tierDepthOf('Ring', 'Ruby Ring', { tierTable: table });
      expect(depth, name).not.toBeNull();
      for (const stat of stats) {
        expect(poe2Policy.isIdentity(stat), `${name} ${stat.text}`).toBe(isIdentity(stat));
        expect(depth?.(stat), `${name} ${stat.text}`).toBe(depthOf(stat, 'Ruby Ring', table));
      }
      expect(poe2Policy.buildQuery(input, stats, {}), name).toEqual(buildQuery(input, stats));
    }
  });

  it('ranks without depth when the run holds no PoE2 table', () => {
    expect(poe2Policy.tierDepthOf('Ring', 'Ruby Ring', { tierTable: null })).toBeNull();
  });
});
