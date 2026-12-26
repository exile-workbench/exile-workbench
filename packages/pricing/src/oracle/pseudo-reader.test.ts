// @layer unit. S13 R39: the PoE2 pseudo listing reader over hand-built tables.
import { describe, expect, it } from 'vitest';
import type { StatFilter } from '../types.ts';
import type { ListingLike } from './listing-read.ts';
import { pseudoReaderOf } from './pseudo-reader.ts';
import type { PseudoStatLine, PseudoTables } from './pseudo-tables.ts';

const stat = (tradeId: string, statRef: string): StatFilter => ({
  tradeIds: [tradeId],
  text: statRef,
  statRef,
  tag: 'pseudo',
  roll: null,
  option: null,
  sourceTiers: [],
  hidden: false,
  disabled: false,
});

const line = (
  ref: string,
  tradeId: string,
  over: Partial<PseudoStatLine> = {},
): PseudoStatLine => ({
  ref,
  tradeIds: [tradeId],
  matchers: [{ text: ref, negate: false }],
  inverted: false,
  ...over,
});

const LIFE = '+# to maximum Life';
const STR = '+# to Strength';
const FIRE = '+#% to Fire Resistance';
const COLD = '+#% to Cold Resistance';
const LIGHT = '+#% to Lightning Resistance';
const ALL = '+#% to all Elemental Resistances';
const SPEED = '#% increased Movement Speed';
const FLASK = '#% increased Flask Charges used';

const tables = (): PseudoTables => {
  const lines: PseudoStatLine[] = [
    line(LIFE, 'explicit.stat_life'),
    line(STR, 'explicit.stat_str'),
    line(FIRE, 'explicit.stat_fire'),
    line(COLD, 'explicit.stat_cold'),
    line(LIGHT, 'explicit.stat_light'),
    line(ALL, 'explicit.stat_all'),
    line(SPEED, 'explicit.stat_speed', {
      matchers: [
        { text: '#% increased Movement Speed', negate: false },
        { text: '#% reduced Movement Speed', negate: true },
      ],
    }),
    line(FLASK, 'explicit.stat_flask', {
      inverted: true,
      matchers: [
        { text: FLASK, negate: false },
        { text: '#% reduced Flask Charges used', negate: true },
      ],
    }),
    line('#% to nothing a listing carries', 'pseudo.pseudo_only', { tradeIds: [] }),
  ];
  return {
    rules: [
      {
        pseudo: '+# total maximum Life',
        group: null,
        stats: [
          { ref: LIFE, multiplier: 1, required: false },
          { ref: STR, multiplier: 0.5, required: false },
        ],
      },
      {
        pseudo: '+#% total Elemental Resistance',
        group: 'to_all_res',
        stats: [FIRE, COLD, LIGHT, ALL].map((ref) => ({ ref, multiplier: 1, required: false })),
      },
      {
        pseudo: '#% increased total Movement Speed',
        group: null,
        stats: [{ ref: SPEED, multiplier: 1, required: true }],
      },
      {
        pseudo: '+# total nothing',
        group: null,
        stats: [{ ref: '#% to nothing a listing carries', multiplier: 1, required: false }],
      },
    ],
    statByRef: (ref) => lines.filter((l) => l.ref === ref),
    elements: new Map([
      [FIRE, ['fire']],
      [COLD, ['cold']],
      [LIGHT, ['lightning']],
      [ALL, ['fire', 'cold', 'lightning']],
    ]),
  };
};

const LIFE_ID = 'pseudo.pseudo_total_life';
const RES_ID = 'pseudo.pseudo_total_elemental_resistance';
const SPEED_ID = 'pseudo.pseudo_increased_movement_speed';
const runStats = (): StatFilter[] => [
  stat(LIFE_ID, '+# total maximum Life'),
  stat(RES_ID, '+#% total Elemental Resistance'),
  stat(SPEED_ID, '#% increased total Movement Speed'),
  stat('pseudo.pseudo_total_nothing', '+# total nothing'),
  stat('pseudo.pseudo_no_rule', 'a ref no rule names'),
  stat('explicit.stat_flask', FLASK),
];

const mod = (hash: string, description: string) => ({ hash, description });
const listing = (mods: Record<string, unknown[]>): ListingLike => ({ item: mods });

describe('pseudo reader', () => {
  it('over hand-built tables, a total sums each feeder\'s roll times its multiplier, a rule whose required feeder is absent has no total, a runeMods line feeds the fold, to_all_res is the all-element sources plus the weakest of fire, cold, lightning with fire winning a tie and a zero total answering none, a roll is negative when the first matching wording is negate XOR the stat is inverted, flips answers true for a droppable non-pseudo stat of the run whose stat is inverted under a wording with no negating word ("15% increased Flask Charges used"), so a word check alone fails it, a stat.-prefixed hash reads as its trade id, a line with no number or an id no kept rule names feeds nothing, and folds holds only the pseudo ids of the run\'s stats whose rule has a feeder with a trade id', () => {
    const reader = pseudoReaderOf(runStats(), tables());
    expect([...reader.folds].toSorted((a, b) => (a < b ? -1 : 1))).toEqual([
      SPEED_ID,
      RES_ID,
      LIFE_ID,
    ]);

    // Multipliers, a rune line, a stat.-prefixed hash and a bare one, a line with no number, an unknown id.
    const rich = listing({
      explicitMods: [
        mod('stat.explicit.stat_life', '+40 to maximum Life'),
        mod('explicit.stat_str', '+20 to [Attributes|Strength]'),
        mod('stat.explicit.stat_life', 'Life of no number'),
        mod('stat.explicit.stat_unknown', '+99 to something else'),
      ],
      runeMods: [mod('stat.explicit.stat_life', '[ShamanOnlyMods|Bonded]: +60 to maximum Life')],
    });
    expect(reader.totalOf(rich, LIFE_ID)).toBe(40 + 10 + 60);
    // A required feeder absent: no total.
    expect(reader.totalOf(rich, SPEED_ID)).toBeNull();
    // An id the reader keeps no rule for.
    expect(reader.totalOf(rich, 'pseudo.pseudo_no_rule')).toBeNull();

    // to_all_res: all-element 10 plus the weakest element.
    const res = listing({
      explicitMods: [
        mod('stat.explicit.stat_fire', '+30% to Fire Resistance'),
        mod('stat.explicit.stat_cold', '+20% to Cold Resistance'),
        mod('stat.explicit.stat_light', '+25% to Lightning Resistance'),
        mod('stat.explicit.stat_all', '+10% to all Elemental Resistances'),
      ],
    });
    expect(reader.totalOf(res, RES_ID)).toBe(10 + 20);
    // Two elements at 0 and no all-element source: the weakest is 0, the total 0 is none.
    const zero = listing({
      explicitMods: [mod('stat.explicit.stat_fire', '+30% to Fire Resistance')],
    });
    expect(reader.totalOf(zero, RES_ID)).toBeNull();

    // A negating wording reads negative; an inverted stat flips a wording with no negating word.
    const slow = listing({
      explicitMods: [mod('stat.explicit.stat_speed', '10% reduced Movement Speed')],
    });
    expect(reader.totalOf(slow, SPEED_ID)).toBe(-10);
    expect(reader.flips('explicit.stat_speed', '10% reduced Movement Speed')).toBe(true);
    expect(reader.flips('explicit.stat_speed', '10% increased Movement Speed')).toBe(false);
    expect(reader.flips('explicit.stat_flask', '15% increased Flask Charges used')).toBe(true);
    // Negated wording on an inverted stat: the two flips cancel.
    expect(reader.flips('explicit.stat_flask', '15% reduced Flask Charges used')).toBe(false);
    expect(reader.flips('explicit.stat_unknown', '15% reduced anything')).toBe(false);
  });
});
