// @layer unit. No row of the Runeshape Combinations panel is lost in silence: a stroke of the picture read as letters behind a row moves it nowhere, and a row's parchment or a gap with nothing read in it is a missing row (27.12.2026).
import type { VisionBand } from '@exile-workbench/contracts/vision';
import { describe, expect, it } from 'vitest';
import { decideScreen } from './decide.ts';
import { createNameIndex } from './name-index.ts';
import { panelLines } from './panel.ts';
import { rightOf } from './screen-lines.ts';
import { record } from './vision.testkit.ts';

type Word = readonly [text: string, x: number, w: number];
/** A line as the reader gave it: its words, y, h. */
type Read = readonly [words: readonly Word[], y: number, h: number];

const HEIGHT = 1440;
const TITLE: Read = [
  [
    ['Ruweshape', 275, 97],
    ['Combimt10Yß', 380, 120],
  ],
  157,
  29,
] as const;
/** A panel with three rows of two lines, then three of one; behind the second a stroke was read as `f."`. */
const ROWS: readonly Read[] = [
  [[['3x Greater Regal Orb', 484, 230]], 271, 21],
  [
    [
      ['3x Greater Chaos Orb', 476, 238],
      ['f."', 734, 27],
    ],
    376,
    21,
  ],
  [
    [
      ['3x Greater Exalted Orb', 464, 250],
      ['•', 724, 4],
    ],
    485,
    20,
  ],
  [[['lx Greater Chaos Orb', 479, 235]], 542, 20],
  [[['lx Greater Exalted Orb', 466, 248]], 605, 20],
  [[['lx Greater Regal Orb', 487, 227]], 671, 21],
] as const;
const BANDS: readonly VisionBand[] = [
  { y: 204, h: 95 },
  { y: 311, h: 95 },
  { y: 419, h: 93 },
  { y: 527, h: 52 },
  { y: 590, h: 52 },
  { y: 654, h: 49 },
] as const;

const decide = (rows: readonly Read[], bands: readonly VisionBand[], scale = 1) => {
  const lines = [TITLE, ...rows].map(([words, y, h]) => {
    const read = words.map(([text, x, w]) => ({
      ...{ text, x: x * scale, y: y * scale },
      ...{ w: w * scale, h: h * scale },
    }));
    // The finders take a line's box from its words.
    return { x: 0, y: 0, w: 0, h: 0, words: read };
  });
  const height = HEIGHT * scale;
  const decision = decideScreen(
    'poe2',
    {
      ...{ lines: [], panel: panelLines(lines, height), cursor: { x: 0, y: 0 }, height },
      bands: bands.map(({ y, h }) => ({ y: y * scale, h: h * scale })),
    },
    createNameIndex(
      [
        ...['Greater Regal Orb', 'Greater Chaos Orb', 'Greater Exalted Orb', 'Chaos Orb'],
        ...["Blacksmith's Whetstone", 'Protective Alloy'],
      ].map((name) => record(name)),
    ),
  );
  if (decision.kind !== 'list') {
    throw new Error(`no list: ${JSON.stringify(decision)}`);
  }
  return decision;
};
const namesOf = ({ rows }: ReturnType<typeof decide>) =>
  rows.map(({ count, match }) => `${String(count)}x ${match?.entry.names[0]?.name ?? '?'}`);
/** Rows of one line as tall as the game draws them, at these places 63 apart. */
const oneLineRows = (places: readonly number[]): readonly Read[] =>
  places.map((at) => [[['lx Greater Regal Orb', 487, 227]], 218 + at * 63, 21]);

const oneLineBands = (count: number): readonly VisionBand[] =>
  Array.from({ length: count }, (_, at) => ({ y: 203 + at * 63, h: 52 }));

describe('the rows of the panel', () => {
  it.each([1, 0.5, 1.5])(
    'are all six with letters read behind one of them, in a window %d times as high',
    (scale) => {
      const decision = decide(ROWS, BANDS, scale);

      expect(namesOf(decision)).toEqual([
        '3x Greater Regal Orb',
        '3x Greater Chaos Orb',
        '3x Greater Exalted Orb',
        '1x Greater Chaos Orb',
        '1x Greater Exalted Orb',
        '1x Greater Regal Orb',
      ]);
      expect(decision).toMatchObject({ isWhole: true, missing: 0 });
    },
  );

  it('are all three with one letter read far behind the middle one', () => {
    const rows: readonly Read[] = [
      [[["6x Blacksmith's Whetstone", 411, 304]], 218, 20],
      [
        [
          ['lx Protective Alloy', 509, 205],
          ['i', 752, 7],
        ],
        279,
        29,
      ],
      [[['lx Chaos Orb', 570, 144]], 344, 20],
    ];
    const decision = decide(rows, oneLineBands(3));

    expect(namesOf(decision)).toEqual([
      "6x Blacksmith's Whetstone",
      '1x Protective Alloy',
      '1x Chaos Orb',
    ]);
    expect(decision).toMatchObject({ isWhole: true, missing: 0 });
  });

  const withSecond = (text: string, x: number, w: number) =>
    decide(ROWS.with(1, [[[text, x, w]], 376, 21]), BANDS);

  it('with a text cut short of the edge are `?` with that text, never a guessed name', () => {
    const decision = withSecond('3x Greater Chaos', 476, 190);

    expect(namesOf(decision)).toHaveLength(6);
    expect(decision.rows[1]).toMatchObject({
      ...{ count: null, match: null },
      line: { text: '3x Greater Chaos', x: 476, w: 190 },
    });
    expect(decision.missing).toBe(0);
  });

  it('with a stroke read as one more letter of the last word are `?` with that text, and move no label', () => {
    const decision = withSecond('3x Greater Chaos Orbf', 476, 285);

    expect(decision.rows[1]).toMatchObject({
      match: null,
      line: { text: '3x Greater Chaos Orbf' },
    });
    expect(rightOf(decision.rows[1]?.line ?? { x: 0, y: 0, w: 0, h: 0 })).toBe(729);
    expect(decision.missing).toBe(0);
  });

  it('with nothing but a rune read as a letter are missing', () => {
    const rune: Read = [[["'to*'", 134, 37]], 376, 21];

    expect(decide(ROWS.with(1, rune), BANDS)).toMatchObject({ isWhole: false, missing: 1 });
  });

  it('with a count of two strokes are of an unknown count: `Il` was a 1 (27.12.2026)', () => {
    const rows: readonly Read[] = [[[['Ilx Protective Alloy', 507, 207]], 282, 26]];

    expect(namesOf(decide(rows, []))).toEqual(['nullx Protective Alloy']);
  });

  it.each([0, 1, 2, 3, 4, 5])('say that one is missing when row %d was not read', (lost) => {
    const decision = decide(ROWS.toSpliced(lost, 1), BANDS);

    expect(decision.rows).toHaveLength(5);
    expect(decision).toMatchObject({ isWhole: false, missing: 1 });
  });

  it.each([
    ['one between two rows', [0, 2], 1],
    ['the first one', [1, 2], 1],
    ['two in two places', [1, 3], 2],
    ['none after the last row: nothing is seen there', [0, 1], 0],
  ])('are told missing by their gaps alone, %s', (_what, places, missing) => {
    expect(decide(oneLineRows(places), [])).toMatchObject({ isWhole: missing === 0, missing });
  });

  it('two side by side that were not read are two by their parchment', () => {
    expect(decide(oneLineRows([0, 3]), oneLineBands(4))).toMatchObject({
      isWhole: false,
      missing: 2,
    });
  });

  it('are told by their gaps alone where a row was read off any parchment', () => {
    const wrong = [...BANDS.slice(1), { y: 720, h: 52 }];

    expect(decide(ROWS, wrong)).toMatchObject({ isWhole: true, missing: 0 });
  });

  it('bright places over the first row and under the panel are none of it', () => {
    const outside = [
      { y: 145, h: 40 },
      { y: 930, h: 52 },
    ];

    expect(decide(ROWS, [...BANDS, ...outside])).toMatchObject({ isWhole: true, missing: 0 });
  });
});
