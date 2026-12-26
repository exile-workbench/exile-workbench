// @layer unit. S39 AC16: the grade itself: what counts as good, wrong and refused for a glass frame and a list row, and the counts line that names the wrong frames.
import type { ItemName } from '@exile-workbench/game-data';
import { createNameIndex } from '@exile-workbench/vision';
import { describe, expect, it } from 'vitest';
import { countsOf, gradeFrame, LinesSchema, TargetsSchema } from './grade.ts';

const name = (text: string): ItemName => ({
  name: text,
  refName: text,
  kind: 'item',
  tradeTag: null,
  bases: [],
});
const index = createNameIndex(['Orb of Fusing', 'Chaos Orb', 'Ward Rune', 'Mind Rune'].map(name));

const centred = (text: string, y: number) => [900, y, 200, 22, text, 1];
const card = (text: string) => [
  centred('CURIO DISPLAY', 200),
  centred(text, 260),
  centred('STACK SIZE: 1/20', 310),
];
const row = (text: string, y: number) => [500, y, 300, 22, text, 1];

const glass = (id: number, more: object) => ({
  set: 'glassA',
  id,
  cursor: [1000, 300],
  kind: 'Currency',
  name: 'Orb of Fusing',
  conf: 'high',
  ...more,
});

const verdicts = (targets: readonly object[], lines: object) => {
  const recorded = LinesSchema.parse(lines);
  return TargetsSchema.parse(targets).flatMap((target) =>
    gradeFrame(target, recorded, { poe1: index, poe2: index }),
  );
};

describe('gradeFrame', () => {
  it('grades a name, a wrong name, a refusal and a right refusal, and leaves out an unsure label', () => {
    const graded = verdicts(
      [
        glass(1, {}),
        glass(2, { name: 'Chaos Orb' }),
        glass(3, {}),
        glass(4, { name: null }),
        glass(5, { conf: 'low' }),
        glass(6, { kind: 'Rare' }),
      ],
      {
        'glassA:1': card('ORB OF FUSING'),
        'glassA:2': card('ORB OF FUSING'),
        'glassA:3': card('SOMETHING ELSE'),
        'glassA:4': card('SOMETHING ELSE'),
        'glassA:5': card('ORB OF FUSING'),
        'glassA:6': card('ORB OF FUSING'),
      },
    );

    expect(graded.map(({ frame, verdict }) => `${frame} ${verdict}`)).toEqual([
      '1 good',
      '2 wrong',
      '3 refused',
      '4 good',
      '6 wrong',
    ]);
    expect(countsOf(graded)).toEqual(['glassA: good 2, wrong 2, refused 1 of 5; wrong: 2 6']);
  });

  it('grades each row of a list: a wrong count and an invented row are wrong, a missing one is refused', () => {
    const rows = [
      [1, 'Ward Rune'],
      [2, 'Mind Rune'],
      [1, 'Orb of Fusing'],
    ];
    const graded = verdicts([{ set: 'poe2list', id: 'a', rows }], {
      'poe2list:a': [row('1x Ward Rune', 200), row('3x Mind Rune', 250), row('1x Chaos Orb', 300)],
    });

    expect(graded.map(({ verdict, said }) => [verdict, said])).toEqual([
      ['good', 'Ward Rune'],
      ['wrong', 'Mind Rune'],
      ['refused', 'Orb of Fusing'],
      ['wrong', 'chaosorb'],
    ]);
  });
});
