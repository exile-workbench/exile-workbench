// @layer unit. The Runeshape Combinations panel as its pictures of 25 to 27.12.2026 were read: the title proves it is open, one row under it is a list, a lost count is no lost name, and a reward that is no single item is no row nobody could name.
import { describe, expect, it } from 'vitest';
import { decideScreen } from './decide.ts';
import { createNameIndex } from './name-index.ts';
import { namesNoItem, panelLines, titleOf } from './panel.ts';
import type { ScreenLine } from './screen-lines.ts';
import { gemRecord, record } from './vision.testkit.ts';

/** A line as the reader gave it: text, x, y, w, h. */
type Read = readonly [string, number, number, number, number];
const linesOf = (read: readonly Read[]): readonly ScreenLine[] =>
  read.map(([text, x, y, w, h]) => ({ text, x, y, w, h }));

const NAMES = [
  ...['Mystic Alloy', 'Masterwork Rune', "Farrul's Rune of Grace", "Farrul's Rune of the Hunt"],
  ...['Ire of Aldur', 'Orb of Annulment', "Hedgewitch Assandra's Rune of Wisdom"],
  ...["Gemcutter's Prism", "Glassblower's Bauble", "Lesser Jeweller's Orb", 'Orb of Chance'],
  ...['Orb of Transmutation', 'Orb of Augmentation', "Medved's Saga", 'Greater Regal Orb'],
  ...[
    'Uncut Skill Gem',
    'Uncut Spirit Gem',
    'Uncut Spirit Gem (Level 18)',
    'Uncut Spirit Gem (Level 19)',
    'Verisium',
  ],
  ...['Rune of Culmination', 'Ward Rune', 'Pious Quarterstaff', 'Fox Idol'],
] as const;
const index = () =>
  createNameIndex([
    ...NAMES.map((name) => record(name)),
    gemRecord('Remnants of Kalguur', 'skill'),
    gemRecord('Grim Pillars', 'skill'),
  ]);

const TITLE = ['Runeshape', 275, 162, 96, 28] as const;
/** The title as the enlarged read gives it. */
const ENLARGED = ['Ruweshape Combimt10Yß', 275, 157, 225, 29] as const;

const decide = (
  lines: readonly Read[],
  { panel = [], height = 1440 }: { panel?: readonly Read[]; height?: number } = {},
) =>
  decideScreen(
    'poe2',
    { lines: linesOf(lines), panel: linesOf(panel), bands: [], cursor: { x: 0, y: 0 }, height },
    index(),
  );

/** The rows as count, name and level, a reward of no single item as its text. */
const rowsOf = (...asked: Parameters<typeof decide>) => {
  const decision = decide(...asked);
  if (decision.kind !== 'list') {
    throw new Error(`no list: ${JSON.stringify(decision)}`);
  }
  return decision.rows.map(({ count, match, noItem, line, level }) =>
    noItem
      ? line.text
      : [count, match?.entry.names[0]?.name ?? '?', ...(level === null ? [] : [level])],
  );
};

describe('the rows under the title', () => {
  it('a count read as `nx` or lost leaves the row its name, with no count', () => {
    expect(
      rowsOf([
        TITLE,
        ['IX Mystic Alloy', 547, 218, 167, 26],
        ['nx Masterwork Rune', 484, 281, 230, 20],
      ]),
    ).toEqual([
      [1, 'Mystic Alloy'],
      [null, 'Masterwork Rune'],
    ]);
    expect(
      rowsOf([
        TITLE,
        ["Farrul's Rune of Grace", 465, 218, 250, 20],
        ["Farrul's Rune of the Hunt", 424, 281, 290, 20],
      ]),
    ).toEqual([
      [null, "Farrul's Rune of Grace"],
      [null, "Farrul's Rune of the Hunt"],
    ]);
  });

  it.each([
    [
      ['IX Ire of Aldur', 558, 268, 157, 20],
      [1, 'Ire of Aldur'],
    ],
    [
      ['3x Orb of Annulment', 479, 268, 235, 21],
      [3, 'Orb of Annulment'],
    ],
    [
      ["IX Hedgewitch Assandra's Rune of Wisdom", 231, 268, 483, 25],
      [1, "Hedgewitch Assandra's Rune of Wisdom"],
    ],
  ] as const)('one row is a list: %j', (read, row) => {
    expect(rowsOf([TITLE, read])).toEqual([row]);
    expect(decide([read])).toMatchObject({ kind: 'not-sure', reason: 'no-list' });
  });

  it('rewards that are no single item are a list of their texts, alone and beside an item', () => {
    expect(
      rowsOf([
        TITLE,
        ['Unique Ring', 578, 219, 137, 25],
        ['Unique Belt', 585, 281, 129, 25],
        ['Unique Amulet', 547, 344, 167, 25],
      ]),
    ).toEqual(['Unique Ring', 'Unique Belt', 'Unique Amulet']);
    expect(
      rowsOf([
        TITLE,
        ['5x Random Currency', 483, 218, 232, 26],
        ['IX Uncut Spirit Gem (Level 19)', 381, 281, 333, 26],
      ]),
    ).toEqual(['5x Random Currency', [1, 'Uncut Spirit Gem (Level 19)', 19]]);
  });

  it('an uncut gem without its level is one gem: the game writes such a row with no count', () => {
    const rows: readonly Read[] = [
      ENLARGED,
      ["2x Gemcutter's Prism", 477, 215, 237, 25],
      ["2x Glassblower's Bauble", 449, 281, 265, 20],
      ["lx Lesser Jeweller's Orb", 456, 343, 258, 25],
      ['Uncut Spirit Gem', 521, 407, 193, 25],
      ['2x Orb of Transmutation', 438, 470, 276, 20],
      ['2x Orb of Augmentation', 445, 533, 268, 25],
    ];

    expect(rowsOf([], { panel: rows })).toEqual([
      [2, "Gemcutter's Prism"],
      [2, "Glassblower's Bauble"],
      [1, "Lesser Jeweller's Orb"],
      [1, 'Uncut Spirit Gem'],
      [2, 'Orb of Transmutation'],
      [2, 'Orb of Augmentation'],
    ]);
  });

  it('a skill whose first word was lost beside the last rune is the skill of its level', () => {
    expect(
      rowsOf([
        ENLARGED,
        ['Level 20: Remnants of Kalguur', 395, 407, 320, 25],
        ['eskill level 20: Grim Pillars', 425, 470, 289, 20],
      ]),
    ).toEqual([
      [1, 'Remnants of Kalguur', 20],
      [1, 'Grim Pillars', 20],
    ]);
  });

  it('a row whose name is not in the data stays `?` beside a known one: no name is guessed under the title', () => {
    expect(
      rowsOf([
        TITLE,
        ['IX Rune of Nowhere', 490, 218, 225, 20],
        ['Rune of Nowhere', 520, 281, 195, 20],
        ['IX Ire of Aldur', 558, 344, 157, 20],
      ]),
    ).toEqual([
      [1, '?'],
      [null, '?'],
      [1, 'Ire of Aldur'],
    ]);
  });

  it('a gem with its level keeps that level when its count was lost', () => {
    expect(rowsOf([TITLE, ['nx Uncut Spirit Gem (Level 19)', 381, 218, 333, 26]])).toEqual([
      [null, 'Uncut Spirit Gem (Level 19)', 19],
    ]);
  });

  it('a name that starts as a lost count does is still that name', () => {
    expect(rowsOf([TITLE, ['Fox Idol', 620, 218, 95, 20]])).toEqual([[null, 'Fox Idol']]);
  });

  it('only a text that ends at the rows’ edge below the title is a row', () => {
    const elsewhere: readonly Read[] = [
      ['Ward Rune', 300, 218, 110, 20],
      ['Ward Rune', 605, 100, 110, 20],
      ['Ward Rune', 605, 930, 110, 20],
      ['O', 146, 795, 11, 18],
    ];

    expect(rowsOf([TITLE, ...elsewhere, ['lx Mystic Alloy', 547, 218, 167, 26]])).toEqual([
      [1, 'Mystic Alloy'],
    ]);
    expect(decide([TITLE, ...elsewhere])).toMatchObject({ kind: 'not-sure', reason: 'no-list' });
  });

  it('stands where the window’s height puts it', () => {
    const half = (read: Read): Read => [
      read[0],
      read[1] / 2,
      read[2] / 2,
      read[3] / 2,
      read[4] / 2,
    ];
    const rows: readonly Read[] = [TITLE, ['IX Ire of Aldur', 558, 268, 157, 20]];

    expect(rowsOf(rows.map(half), { height: 720 })).toEqual([[1, 'Ire of Aldur']]);
    expect(decide(rows.map(half)).kind).toBe('not-sure');
  });
});

describe('whether every row was read', () => {
  /** Rows by the top of their text: one line high they stand 63 apart, two lines high 107. */
  const wholeWith = (...tops: readonly number[]): unknown =>
    decide([ENLARGED, ...tops.map((y): Read => ['lx Ward Rune', 580, y, 135, 20])]);

  it.each([
    ['one row of one line', [218], true],
    ['one row of two lines', [268], true],
    ['two rows of two lines', [268, 375], true],
    ['a row of two lines after one of one, and one after it', [218, 331, 388], true],
    [
      'ten rows: the panel has room for one more',
      Array.from({ length: 10 }, (_, i) => 218 + i * 63),
      true,
    ],
    [
      'eleven rows: there may be more below',
      Array.from({ length: 11 }, (_, i) => 218 + i * 63),
      false,
    ],
    ['nothing read where the first row stands', [281], false],
    ['nothing read between two rows', [218, 344], false],
  ])('%s', (_what, tops, isWhole) => {
    expect(wholeWith(...tops)).toMatchObject({ kind: 'list', isWhole });
  });
});

describe('the enlarged lines', () => {
  const whole: readonly Read[] = [TITLE, ['nx Masterwork Rune', 484, 281, 230, 20]];

  it('take the place of the whole picture’s when they hold the title, and only then', () => {
    const row: Read = ['lx Masterwork Rune', 484, 281, 230, 20];

    expect(rowsOf(whole, { panel: [ENLARGED, row] })).toEqual([[1, 'Masterwork Rune']]);
    expect(rowsOf(whole, { panel: [row] })).toEqual([[null, 'Masterwork Rune']]);
  });

  it('are never a card’s: the card under the cursor is that of the whole picture', () => {
    const card: readonly Read[] = [
      ['CURIO DISPLAY', 600, 200, 160, 22],
      ['WARD RUNE', 620, 260, 120, 22],
      ['STACK SIZE: 1/20', 590, 310, 180, 22],
    ];
    const screen = { bands: [], cursor: { x: 680, y: 290 }, height: 1440 };

    expect(decideScreen('poe2', { ...screen, lines: linesOf(card), panel: [] }, index()).kind).toBe(
      'item',
    );
    expect(decideScreen('poe2', { ...screen, lines: [], panel: linesOf(card) }, index()).kind).toBe(
      'not-sure',
    );
  });

  it.each(['Runes', 'Reshape', 'Runeshape'])(
    'a stray `%s` over a line that ends at the rows’ edge takes no card away',
    (stray) => {
      const card: readonly Read[] = [
        [stray, 275, 162, 96, 28],
        ['Nothing known', 555, 281, 160, 20],
        ['CURIO DISPLAY', 1000, 200, 160, 22],
        ['WARD RUNE', 1020, 260, 120, 22],
        ['STACK SIZE: 1/20', 990, 310, 180, 22],
      ];
      const screen = {
        lines: linesOf(card),
        panel: [],
        bands: [],
        cursor: { x: 1080, y: 290 },
        height: 1440,
      };

      expect(decideScreen('poe2', screen, index()).kind).toBe('item');
    },
  );

  it('end at their last word: a speck of the paper behind it moves no edge', () => {
    const word = (text: string, x: number, w: number) => ({ text, x, y: 471, w, h: 24 });
    const words = [word('Unique', 579, 78), word('Bow', 668, 47), word(',', 724, 4)];
    const speck = { x: 100, y: 471, w: 4, h: 4, words: [{ ...word('•', 100, 4), h: 4 }] };

    expect(panelLines([{ x: 579, y: 471, w: 149, h: 24, words }, speck], 1440)).toEqual([
      { text: 'Unique Bow', x: 579, y: 471, w: 136, h: 24 },
      { text: '•', x: 100, y: 471, w: 4, h: 4 },
    ]);
  });
});

describe('the texts', () => {
  const isTitle = (text: string): boolean =>
    titleOf(linesOf([[text, 275, 162, 96, 28]])) !== undefined;

  it.each([
    ...['Runeshape Combinations', 'Ruæshape Combimüows', 'Zuneshape', 'Ruweshape Combimüou'],
    ...[
      'Ruweshape C00iwat10W6',
      'Ruweshape Combimt10Yß',
      'Runeshape Combimttou',
      'Ruweshape CorOimüows',
      ', Ruæshape Coubimüows',
      '• 1 Zuneshape',
      'Runesue icrJimücwc',
    ],
  ])('%s is the title', (text) => {
    expect(isTitle(text)).toBe(true);
  });

  it.each([
    'Rune of Culmination',
    'Open Runeshape Tome',
    'Grand Expedition',
    'Runes',
    'Recombination',
    ', .',
    '',
  ])('%s is not the title', (text) => {
    expect(isTitle(text)).toBe(false);
  });

  it.each([
    ...['Unique Two Hand Mace', 'Rare Unique Item', 'Very Rare Unique item', 'Verisium Pile'],
    ...['5x Random Currency', '10x Random Currency', 'Unlque Wand'],
  ])('%s names no single item', (text) => {
    expect(namesNoItem(text)).toBe(true);
  });

  it.each(['Verisium', 'Pious Quarterstaff', 'lx Orb of Chance', 'Uncut Spirit Gem', ''])(
    '%s is not one of those',
    (text) => {
      expect(namesNoItem(text)).toBe(false);
    },
  );
});
