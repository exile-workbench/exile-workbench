// @layer unit. S13 R22, R24, AC24: the blended key reads the value key's row before the trade id's.
import { describe, expect, it } from 'vitest';
import { blendedKey, keyedStat } from './blend.ts';

const stat = {
  tradeIds: ['explicit.stat_3299347043'],
  sourceTiers: [1],
  sourceNames: ['Life'],
} as const;

describe('blended key', () => {
  it("a stat with value key nt:Life#T1 takes that row over its trade id's row, and with no value-key row takes the trade id's row", () => {
    const valueRow = { ewma: 4, samples: 12 };
    const idRow = { ewma: 10, samples: 2 };

    expect(
      keyedStat(stat, {
        prior: 1.6,
        view: new Map([
          ['nt:Life#T1', valueRow],
          ['explicit.stat_3299347043', idRow],
        ]),
      }),
    ).toEqual(blendedKey(1.6, valueRow));
    expect(
      keyedStat(stat, { prior: 1.6, view: new Map([['explicit.stat_3299347043', idRow]]) }),
    ).toEqual(blendedKey(1.6, idRow));
    expect(keyedStat(stat, { prior: 1.6, view: new Map() })).toEqual({ key: 1.6, source: 'prior' });
  });
});
