// @layer unit. The words of a label and where the labels stand: beside the rows' text, never over it, inside the page, at 100, 125 and 150 % scaling.
import { parseWith } from '@exile-workbench/contracts';
import { VisionAnswerSchema, type VisionAnswer } from '@exile-workbench/contracts/vision';
import { describe, expect, it } from 'vitest';
import { boxLines, placeBox, placeLabels, rowLabels, summaryOf, type Viewport } from './screen.ts';

type ListAnswer = Extract<VisionAnswer, { readonly kind: 'list' }>;
type Box = ListAnswer['rows'][number]['box'];

const item = (name: string, more: object = {}) => ({
  name,
  score: 100,
  price: { chaos: 4, divine: 0.02, exalted: 8 },
  why: null,
  warnings: [],
  ...more,
});
const row = (text: string, named: object | null, more: object = {}) => ({
  text,
  box: { x: 100, y: 100, w: 200, h: 22 },
  count: 1,
  level: null,
  item: named,
  ...more,
});

const answerOf = (value: object): VisionAnswer => {
  const parsed = parseWith(VisionAnswerSchema, 'VisionAnswer', value);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed));
  }
  return parsed.value;
};
const listOf = (rows: readonly object[], more: object = {}): ListAnswer => {
  const answer = answerOf({
    ...{ kind: 'list', game: 'poe2', rows, isWhole: true, best: null, unpriced: 0 },
    ...more,
  });
  if (answer.kind !== 'list') {
    throw new Error('not a list');
  }
  return answer;
};

describe('the words of a label', () => {
  it('a count gives the price of all and of one, and the dearest row its mark', () => {
    const answer = listOf(
      [
        row(
          "6x Armourer's Scrap",
          item("Armourer's Scrap", {
            price: { chaos: 4, divine: 0.02, exalted: 8, stack: { size: 6, total: 24 } },
          }),
        ),
        row('1x Ward Rune', item('Ward Rune')),
      ],
      { best: { row: 0, mark: 'best' } },
    );

    expect(rowLabels(answer, 'exalted')).toEqual([
      {
        kind: 'priced',
        main: '48 exalted',
        each: '6 × 8 exalted',
        name: "Armourer's Scrap",
        notes: [],
        mark: 'best',
      },
      { kind: 'priced', main: '8 exalted', each: null, name: 'Ward Rune', notes: [], mark: null },
    ]);
  });

  it.each([
    { what: 'the price window’s unit', price: { chaos: 4, divine: 0.02 }, main: '4 chaos' },
    {
      what: 'its exalted under a price window in exalted',
      price: { chaos: 4, divine: 0.02, exalted: 8 },
      unit: 'exalted',
      main: '8 exalted',
    },
    {
      what: 'chaos where no exalted is known',
      price: { chaos: 4, divine: 0.02 },
      unit: 'exalted',
      main: '4 chaos',
    },
    {
      what: 'divine from one on',
      price: { chaos: 300, divine: 1.5, exalted: 600 },
      unit: 'exalted',
      main: '1.5 divine',
    },
    {
      what: 'a price too small to write',
      price: { chaos: 0.004, divine: 0.00002 },
      main: '< 0.01 chaos',
    },
  ] as const)('a price is said in $what: $main', ({ price, main, ...more }) => {
    const unit = 'unit' in more ? more.unit : 'chaos';
    const [label] = rowLabels(listOf([row('1x Ward Rune', item('Ward Rune', { price }))]), unit);

    expect(label?.main).toBe(main);
  });

  it('a row nobody could name is `?` with its text, one with no price says so, and the summary counts both (AC2)', () => {
    const answer = listOf(
      [
        row('1x Rune of Nowhere', null),
        row('1x Ward Rune', item('Ward Rune', { price: null, why: 'no price known' })),
        row('1x Mind Rune', item('Mind Rune')),
      ],
      { unpriced: 2 },
    );

    expect(
      rowLabels(answer, 'chaos').map(({ kind, main, name, notes }) => [kind, main, name, notes]),
    ).toEqual([
      ['unread', '?', '1x Rune of Nowhere', ['no price known']],
      ['no-price', 'no price known', 'Ward Rune', []],
      ['priced', '4 chaos', 'Mind Rune', []],
    ]);
    expect(summaryOf(answer)).toBe('2 of 3 rows without a price');
    expect(summaryOf(listOf([row('1x Mind Rune', item('Mind Rune'))]))).toBeNull();
  });

  it('a row whose count nobody could read shows the price of one and says so, one with no price only that', () => {
    const lost = { count: null } as const;
    const rows = [
      row('nx Mind Rune', item('Mind Rune'), lost),
      row('nx Ward Rune', item('Ward Rune', { price: null, why: 'no price known' }), lost),
    ];

    expect(rowLabels(listOf(rows), 'exalted')).toMatchObject([
      { kind: 'priced', main: '8 exalted', each: 'for one, count not read', name: 'Mind Rune' },
      { kind: 'no-price', main: 'no price known', each: null },
    ]);
  });

  it('a reward that is no single item says so with its text, and the summary counts it apart from the rows with no price', () => {
    const noItem = (text: string) => row(text, null, { count: null, noItem: true });
    const answer = listOf(
      [noItem('Unique Ring'), noItem('5x Random Currency'), row('1x Rune of Nowhere', null)],
      { unpriced: 3 },
    );

    expect(rowLabels(answer, 'chaos')[0]).toEqual({
      ...{ kind: 'no-item', main: 'no single item', each: null, name: 'Unique Ring' },
      ...{ notes: [], mark: null },
    });
    expect(summaryOf(answer)).toBe('1 of 3 rows without a price, 2 rows with no single item');
    expect(summaryOf(listOf([noItem('Unique Ring')], { unpriced: 1 }))).toBe(
      '1 row with no single item',
    );
  });

  it('a row of the panel nobody read has no label, so the summary says it first', () => {
    const priced = row('1x Mind Rune', item('Mind Rune'));

    expect(summaryOf(listOf([priced], { isWhole: false, missing: 1 }))).toBe('1 row not read');
    expect(
      summaryOf(
        listOf([priced, row('1x Rune of Nowhere', null)], {
          ...{ isWhole: false, missing: 2, unpriced: 1 },
        }),
      ),
    ).toBe('2 rows not read, 1 of 2 rows without a price');
  });

  it('a gem asked for at any level shows the least it costs, and nothing beside it (R26)', () => {
    const [label] = rowLabels(
      listOf([row('Skill: Rain of Blades', item('Rain of Blades', { floor: true }))]),
      'exalted',
    );

    expect(label).toMatchObject({ kind: 'priced', main: 'from 8 exalted', each: null, notes: [] });
  });

  it('a gem that waits for the trade site says so, and the summary counts the waiting apart from the ones with no price (R26)', () => {
    const waiting = row(
      'Skill: Rain of Blades',
      item('Rain of Blades', { price: null, why: null, ask: 'Rarity: Gem' }),
    );
    const answer = listOf(
      [row('Verisium Pile', null), waiting, row('1x Mind Rune', item('Mind'))],
      {
        unpriced: 2,
      },
    );

    expect(rowLabels(answer, 'chaos')[1]).toMatchObject({
      kind: 'waiting',
      main: 'asking…',
      name: 'Rain of Blades',
    });
    expect(summaryOf(answer)).toBe('asking the trade site for 1 row, 1 of 3 rows without a price');
    expect(summaryOf(listOf([waiting], { unpriced: 1 }))).toBe('asking the trade site for 1 row');
  });
});

describe('the box by the cursor', () => {
  const FAILED = { kind: 'failed', text: 'not sure: no daemon' } as const;
  const KEYS = ['CapsLock', 'Ctrl + D'];
  const COPY = 'If the game copies this item, press CapsLock or Ctrl + D on it.';
  const lines = (value: object) =>
    boxLines({ kind: 'answer', answer: answerOf({ game: 'poe1', ...value }) }, 'chaos', KEYS);

  it('a unique shows its name and the rolls warning, a Replica with no line says so and names the keys that copy (R3, R16, AC10)', () => {
    const warnings = ['by name: its rolls were not read'];

    expect(lines({ kind: 'item', read: 'BLOODPLAY', ...item('Bloodplay', { warnings }) })).toEqual({
      main: '4 chaos',
      rest: ['Bloodplay', ...warnings],
    });
    expect(
      lines({
        kind: 'item',
        read: 'REPLICA BLOODPLAY',
        ...item('Replica Bloodplay', { price: null, why: 'no price known' }),
      }),
    ).toEqual({ main: 'no price known', rest: ['Replica Bloodplay', COPY] });
  });

  it('a refusal shows its reason and the text that was read, a failure its words, both the keys that copy, a list nothing', () => {
    const text = 'not sure: the name is not in the item data';
    const list = listOf([row('1x Mind Rune', item('Mind Rune'))]);

    expect(lines({ kind: 'not-sure', reason: 'not-known', text, read: 'ORB OF NOWHERE' })).toEqual({
      main: text,
      rest: ['“ORB OF NOWHERE”', COPY],
    });
    expect(boxLines(FAILED, 'chaos', KEYS)).toEqual({ main: FAILED.text, rest: [COPY] });
    expect(boxLines({ kind: 'answer', answer: list }, 'chaos', KEYS)).toBeNull();
  });

  it('names the one key that is set, and none when both are cleared', () => {
    expect(boxLines(FAILED, 'chaos', ['Ctrl + D'])?.rest).toEqual([
      'If the game copies this item, press Ctrl + D on it.',
    ]);
    expect(boxLines(FAILED, 'chaos', [])?.rest).toEqual([]);
  });

  it('grows from the cursor towards the middle of the page, from a cursor outside it too', () => {
    const view: Viewport = { width: 1000, height: 800, scale: 1.25 };

    expect(placeBox({ x: 125, y: 125 }, view)).toEqual({ left: 116, top: 116 });
    expect(placeBox({ x: 1125, y: 875 }, view)).toEqual({ right: 116, bottom: 116 });
    expect(placeBox({ x: -500, y: 5000 }, view)).toEqual({ left: 16, bottom: 16 });
  });
});

// ---- places

const FULL_HD = { width: 1920, height: 1080, scale: 1 } as const;

/** Rows of 22 px text in client pixels, all ending at `right`, `pitch` apart. */
const boxesOf = (
  right: number,
  { pitch = 63, count = 10, top = 300 }: { pitch?: number; count?: number; top?: number } = {},
): readonly Box[] =>
  Array.from({ length: count }, (_, i) => {
    const w = 180 + (i % 3) * 60;
    return { x: right - w, y: top + i * pitch, w, h: 22 };
  });

/** A label or a text in CSS pixels, a label at its widest. */
type Area = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

const meets = (a: Area, b: Area): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const isInside = ({ x, y, w, h }: Area, { width, height }: Viewport): boolean =>
  x >= 0 && y >= 0 && x + w <= width && y + h <= height;

const areasOf = (boxes: readonly Box[], view: Viewport): readonly Area[] => {
  const { rows, summary, height } = placeLabels(boxes, view);
  return [...rows.map((place) => ({ place, h: height })), { place: summary, h: height }].map(
    ({ place, h }) => ({
      x: 'left' in place ? place.left : view.width - place.right - place.maxWidth,
      y: place.top,
      w: place.maxWidth,
      h,
    }),
  );
};

describe('the places of the labels', () => {
  it.each([
    { width: 2560, height: 1440, scale: 1, right: 1400 },
    { width: 2560, height: 1440, scale: 1.25, right: 1400 },
    { width: 2560, height: 1440, scale: 1.5, right: 1400 },
    { width: 1920, height: 1080, scale: 1.5, right: 1050 },
    // The list at the right edge, then little room on both sides, then a window as narrow as the list.
    { width: 1920, height: 1080, scale: 1, right: 1900 },
    { width: 800, height: 1000, scale: 1, right: 700 },
    { width: 340, height: 1000, scale: 1, right: 330 },
  ])(
    'in $width x $height at scale $scale, a list ending at $right: every label stands inside the page, over no text and no other label',
    ({ width, height, scale, right }) => {
      const view: Viewport = { width: width / scale, height: height / scale, scale };
      const boxes = boxesOf(right, { top: 120 });
      const texts = boxes.map(({ x, y, w, h }) => ({
        x: x / scale,
        y: y / scale,
        w: w / scale,
        h: h / scale,
      }));
      const areas = areasOf(boxes, view);

      expect(areas.filter((area) => !isInside(area, view))).toEqual([]);
      expect(areas.filter((area) => texts.some((text) => meets(area, text)))).toEqual([]);
      expect(
        areas.filter((area, i) => areas.some((other, j) => i !== j && meets(area, other))),
      ).toEqual([]);
    },
  );

  it('the label stands at the middle of its row and right after its text', () => {
    const [first] = placeLabels(boxesOf(1400), { width: 2048, height: 1152, scale: 1.25 }).rows;

    // The text ends at 1400 / 1.25 = 1120 and its middle is (300 + 11) / 1.25 = 248.8.
    expect(first).toEqual({ left: 1128, maxWidth: 916, top: 236.8 });
  });

  it('a label is no taller than its row: a small window has small labels', () => {
    const height = (pitch: number, view: Viewport) =>
      placeLabels(boxesOf(500, { pitch }), view).height;

    expect(height(63, FULL_HD)).toBe(24);
    expect(height(30, { width: 1280, height: 720, scale: 1.5 })).toBe(18);
  });

  it('the summary stands over the first row, and under the last one when there is no room over it', () => {
    const top = (boxes: readonly Box[]) => placeLabels(boxes, FULL_HD).summary.top;

    expect(top(boxesOf(500))).toBe(271);
    expect(top(boxesOf(500, { top: 10, count: 2 }))).toBe(100);
  });
});
