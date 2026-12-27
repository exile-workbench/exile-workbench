// @layer unit. PoE2's reward list: its rows, counts and levels, the `?` rows, and the lines that are no list.
import { describe, expect, it } from 'vitest';
import type { ListDecision } from './decision.ts';
import { decideScreen } from './decide.ts';
import { createNameIndex } from './name-index.ts';
import type { ScreenLine } from './screen-lines.ts';
import { gemRecord, lineAt, poe2Names, record, rewardRow } from './vision.testkit.ts';

const RIGHT = 900;
const PITCH = 50;

const panel = (texts: readonly string[]): readonly ScreenLine[] =>
  texts.map((text, i) => rewardRow(text, RIGHT - (i % 3), 200 + i * PITCH));

const ROWS = [
  '1x Ancient Rune of Dueling',
  "2x Artificer's Orb",
  '1x Rune of Vital Flame',
  '1x Ward Rune',
  '1x Mind Rune',
  "6x Armourer's Scrap",
  '1x Rune of Reach',
  '1x Orb of Alchemy',
] as const;

const LEVELLED = [
  'Thaumaturgic Flux (Level 17)',
  'Thaumaturgic Flux (Level 18)',
  'Uncut Skill Gem',
] as const;

const GEMS = [
  ...['Rain of Blades', 'Wardbound Minions', 'Voltaic Barrier', 'Hollow Shell'],
  ...['Explosive Transmutation', 'Animus Splinters', 'Powered by Verisium'],
].map((name) => gemRecord(name, 'skill'));
const SUPPORTS = ['Runic Infusion', 'Runic Extraction', 'Fist Of Kalguur'].map((name) =>
  gemRecord(name, 'support'),
);

const decide = (
  lines: readonly ScreenLine[],
  o: {
    readonly cursor?: { readonly x: number; readonly y: number };
    readonly height?: number;
  } = {},
) =>
  decideScreen(
    'poe2',
    { lines, panel: [], bands: [], cursor: o.cursor ?? { x: 0, y: 0 }, height: o.height ?? 1440 },
    createNameIndex([
      ...poe2Names(),
      ...LEVELLED.map((name) => record(name)),
      ...GEMS,
      ...SUPPORTS,
      gemRecord('Unleash', 'skill', 'support'),
      record('Hollow Shell Fragment'),
    ]),
  );

const listOf = (lines: readonly ScreenLine[]): ListDecision => {
  const decision = decide(lines);
  if (decision.kind !== 'list') {
    throw new Error(`no list: ${JSON.stringify(decision)}`);
  }
  return decision;
};

const shown = (decision: ListDecision) =>
  decision.rows.map(({ count, level, match }) => [
    count,
    match?.entry.names[0]?.name ?? '?',
    ...(level === null ? [] : [level]),
  ]);

describe('the reward list', () => {
  it('is its 8 rows with their counts, the same with the cursor anywhere (AC1)', () => {
    const lines = [lineAt('Ruweshape Combimt10H', 700, 130), ...panel(ROWS)];
    const decision = listOf(lines);

    expect(shown(decision)).toEqual([
      [1, 'Ancient Rune of Dueling'],
      [2, "Artificer's Orb"],
      [1, 'Rune of Vital Flame'],
      [1, 'Ward Rune'],
      [1, 'Mind Rune'],
      [6, "Armourer's Scrap"],
      [1, 'Rune of Reach'],
      [1, 'Orb of Alchemy'],
    ]);
    for (const cursor of [
      { x: 850, y: 300 },
      { x: 2500, y: 1400 },
    ]) {
      expect(decide(lines, { cursor })).toEqual(decision);
    }
  });

  it('keeps a row whose name is not in the data as `?` with its text (AC2)', () => {
    const decision = listOf(panel([...ROWS.slice(0, 3), '3x Rune of Nowhere']));

    expect(shown(decision)).toContainEqual([3, '?']);
    expect(decision.rows.at(-1)?.line.text).toBe('3x Rune of Nowhere');
  });

  it.each(['?x Ward Rune', 'x Ward Rune', '0x Ward Rune', 'Ward Rune'])(
    'a row whose count is unreadable (%s) is `?`, first, last or between: no count is guessed',
    (text) => {
      for (const at of [0, 1, 3]) {
        const texts: string[] = ROWS.slice(0, 3);
        texts.splice(at, 0, text);
        const decision = listOf(panel(texts));

        expect(shown(decision)[at]).toEqual([null, '?']);
        expect(decision.rows).toHaveLength(4);
      }
    },
  );

  it('reads `l` and `I` of a count as 1', () => {
    expect(shown(listOf(panel(['lx Ward Rune', 'I2x Mind Rune'])))).toEqual([
      [1, 'Ward Rune'],
      [12, 'Mind Rune'],
    ]);
  });

  it('takes the name with its level where the data names each level, else cuts the level off', () => {
    const decision = listOf(
      panel([
        '1x Thaumaturgic Flux (Level 18)',
        '1x Orb of Alchemy (Level 3)',
        '1x Uncut Skill Gem (Level 15)',
      ]),
    );

    expect(shown(decision)).toEqual([
      [1, 'Thaumaturgic Flux (Level 18)', 18],
      [1, 'Orb of Alchemy', 3],
      [1, 'Uncut Skill Gem', 15],
    ]);
  });

  it('never answers a level the data does not hold with another level', () => {
    const decision = listOf(panel(['1x Thaumaturgic Flux (Level 19)', ...ROWS.slice(0, 2)]));

    expect(shown(decision)[0]).toEqual([1, '?', 19]);
  });

  it('refuses the one level the data holds for a row of another level, near as the names are', () => {
    const index = createNameIndex([...poe2Names(), record('Thaumaturgic Flux (Level 18)')]);
    const lines = panel(['1x Thaumaturgic Flux (Level 19)', ...ROWS.slice(0, 2)]);
    const screen = { lines, panel: [], bands: [], cursor: { x: 0, y: 0 }, height: 1440 };
    const decision = decideScreen('poe2', screen, index);

    expect(decision).toMatchObject({ kind: 'list', rows: [{ level: 19, match: null }, {}, {}] });
  });

  it('reads the gem rows of 25.12.2026 as the reader gave them, two of them cut in two, one of each (AC17)', () => {
    const read: readonly (readonly [string, ...(readonly [number, number, number, number])])[] = [
      ['Verisium Pile', 567, 218, 148, 20],
      ['Sklll', 495, 281, 44, 20],
      ['•', 522, 282, 3, 4],
      [': Rain of Blades', 543, 281, 171, 20],
      ['Support: Runic Infusion', 447, 344, 266, 25],
      ['Support: Runic Extraction', 424, 408, 289, 24],
      ['Support: Fist Of Kalguur', 443, 470, 272, 26],
      ['Skill: Wardbound Minions', 422, 533, 292, 20],
      ['PLACE YOUR EXPLOSIVES, THEN USE THE DETONATOR', 882, 331, 718, 24],
      ['Skill:', 375, 722, 51, 20],
      ['Skill: Voltaic Barrier', 492, 596, 224, 20],
      ['Skill: Hollow Shell', 511, 659, 202, 20],
      ['Explosive Transmutation', 438, 722, 276, 25],
      ['Skill: Animus Splinters', 463, 785, 251, 25],
      ['Reach the Western Gateway', 2265, 540, 237, 20],
    ];
    const decision = listOf(read.map(([text, x, y, w, h]) => ({ text, x, y, w, h })));

    expect(shown(decision)).toEqual([
      [null, '?'],
      [1, 'Rain of Blades'],
      [1, 'Runic Infusion'],
      [1, 'Runic Extraction'],
      [1, 'Fist Of Kalguur'],
      [1, 'Wardbound Minions'],
      [1, 'Voltaic Barrier'],
      [1, 'Hollow Shell'],
      [1, 'Explosive Transmutation'],
      [1, 'Animus Splinters'],
    ]);
    expect(decision.rows[0]?.line.text).toBe('Verisium Pile');
    expect(decision.rows[8]?.line).toMatchObject({ x: 375, y: 722, w: 339, h: 25 });
  });

  it.each([
    [32, 'Hollow Shell'],
    [33, '?'],
  ])(
    'a cut row’s name %d px behind its head of 20 px reads %s: 1.6 heights is the limit',
    (gap, name) => {
      const [head, rest] = ['Skill:', 'Hollow Shell'] as const;
      const cut = { y: 189, h: 20 } as const;
      const decision = listOf([
        ...panel(ROWS.slice(1, 3)).map((line) => ({ ...line, y: line.y + 50 })),
        { text: rest, x: 700, w: 200, ...cut },
        { text: head, x: 650 - gap, w: 50, ...cut },
      ]);

      expect(shown(decision)[0]?.[1]).toBe(name);
    },
  );

  it('counted rows and gem rows are one list, a printed level is the row’s (AC17)', () => {
    const decision = listOf(
      panel([
        '1x Thaumaturgic Flux (Level 18)',
        'ESkill Level 20: POWered by Verisium',
        'Support: Runic Infusion',
        "6x Armourer's Scrap",
      ]),
    );

    expect(shown(decision)).toEqual([
      [1, 'Thaumaturgic Flux (Level 18)', 18],
      [1, 'Powered by Verisium', 20],
      [1, 'Runic Infusion'],
      [6, "Armourer's Scrap"],
    ]);
  });

  it.each([
    ['Support: Rain of Blades', 'a skill said to be a support'],
    ['Skill: Runic Infusion', 'a support said to be a skill'],
    ['Skill: Ward Rune', 'a rune said to be a skill'],
    ['Skill: Rain of Knives', 'a gem the data does not hold'],
  ])('%s is `?`: %s (AC17)', (text) => {
    const decision = listOf(panel([text, ...ROWS.slice(0, 2)]));

    expect(shown(decision)[0]).toEqual([1, '?']);
  });

  it('a name a skill and a support share is the gem the row says', () => {
    const { rows } = listOf(panel(['Support: Unleash', 'Skill: Unleash']));

    expect(rows.map(({ match }) => match?.entry.names.map(({ gem }) => gem))).toEqual([
      [['support']],
      [['skill']],
    ]);
  });

  it.each([
    ['one known row', panel(['1x Ward Rune', '1x Rune of Nowhere'])],
    ['one known gem', panel(['Skill: Rain of Blades', 'Skill: Travel to Caer Tarth'])],
    [
      'the quest list',
      panel(['Legacy of the Precursors', 'Reach the Western Gateway', 'Hilda’s Hunting']),
    ],
    [
      'a support gem’s tooltip',
      panel([
        'RUNIC INFUSION',
        'Support',
        'Supports any Skill that Hits',
        'SKILLS CAN BE MANAGED IN THE SKILLS PANEL.',
      ]),
    ],
    [
      'the skills panel',
      panel(['Rain of Blades', 'Level 17', 'Hollow Shell', 'Level 17', 'Support Gems']),
    ],
    [
      'gems named in chat',
      [
        lineAt('@SomePlayer wtb Skill: Rain of Blades', 300, 900),
        lineAt('$Other: Skill: Hollow Shell', 260, 930),
      ],
    ],
    [
      'rows that do not end at one edge',
      [rewardRow('1x Ward Rune', 900, 200), rewardRow('1x Mind Rune', 907, 250)],
    ],
    ['nothing read', []],
  ])('%s is no list', (_what, lines) => {
    expect(decide(lines)).toEqual({ kind: 'not-sure', reason: 'no-list', read: null });
  });

  it('scales the edge with the window: 6 px at 1440 lines are 3 at 720', () => {
    const lines = [rewardRow('1x Ward Rune', 900, 200), rewardRow('1x Mind Rune', 905, 250)];

    expect(decide(lines).kind).toBe('list');
    expect(decide(lines, { height: 720 }).kind).toBe('not-sure');
  });

  it.each([
    ['are whole one pitch apart', [0, 1, 2, 3], true],
    ['are whole round a row of two lines', [0, 1, 2.4, 3.4], true],
    ['are not whole round a place with nothing read', [0, 1, 3, 4], false],
    ['are not whole when nothing was read in the only gap', [0, 2], false],
    ['are whole when nine', [0, 1, 2, 3, 4, 5, 6, 7, 8], true],
    [
      'are not whole when they fill the panel: it may be scrolled',
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      false,
    ],
  ])('the rows %s (R18)', (_what, places, whole) => {
    const lines = places.map((at) => rewardRow('1x Ward Rune', RIGHT, 200 + at * 63));

    expect(listOf(lines).isWhole).toBe(whole);
  });

  it('leaves out text of the same form that stands elsewhere (chat)', () => {
    const lines = [...panel(ROWS.slice(0, 4)), rewardRow('9x Orb of Alchemy', 400, 220)];

    expect(listOf(lines).rows).toHaveLength(4);
  });
});
