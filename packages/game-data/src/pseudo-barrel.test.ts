// @layer unit. S13b Task 10: the pricing barrel exports pseudoReaderOf and its table types, which Task 11 builds.
import {
  pseudoReaderOf,
  type PseudoReader,
  type PseudoRuleData,
  type PseudoStatLine,
  type PseudoTables,
} from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';

const LIFE = '+# to maximum Life';

const tables = (): PseudoTables => {
  const rule: PseudoRuleData = {
    pseudo: '+# total maximum Life',
    group: null,
    stats: [{ ref: LIFE, multiplier: 1, required: false }],
  };
  const line: PseudoStatLine = {
    ref: LIFE,
    tradeIds: ['explicit.stat_3299347043'],
    matchers: [{ text: LIFE, negate: false }],
    inverted: false,
  };
  return { rules: [rule], statByRef: (ref) => (ref === LIFE ? [line] : []), elements: new Map() };
};

describe('pricing pseudo exports', () => {
  it('pseudoReaderOf and the PseudoTables type resolve by package name from @exile-workbench/pricing and fold a hand-built table', () => {
    const reader: PseudoReader = pseudoReaderOf(
      [
        {
          tradeIds: ['pseudo.pseudo_total_life'],
          text: '+# total maximum Life',
          statRef: '+# total maximum Life',
          tag: 'pseudo',
          roll: null,
          option: null,
          sourceTiers: [],
          hidden: false,
          disabled: false,
        },
      ],
      tables(),
    );
    const listing = {
      item: {
        explicitMods: [
          { hash: 'stat.explicit.stat_3299347043', description: '+70 to maximum Life' },
        ],
      },
    };
    expect([...reader.folds]).toEqual(['pseudo.pseudo_total_life']);
    expect(reader.totalOf(listing, 'pseudo.pseudo_total_life')).toBe(70);
  });
});
