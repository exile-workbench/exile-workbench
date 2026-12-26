// @layer unit. The corpus comparison: the 1e-9 margin, missing against 0, infinity, and a file text that reads back equal.
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { ExpectedSchema, differences, toFileText, type Expected } from './measurement.ts';

const expected = (outputs: Expected['outputs']): Expected => ({
  pobCommit: 'abc',
  identity: {
    pobVersion: '2.0',
    class: 'Witch',
    ascendancy: 'Occultist',
    level: 99,
    tree: '3_13',
    passives: 122,
    ascendancyPassives: 8,
    mainSkill: 'Vortex',
    weaponSet: null,
    warnings: [],
  },
  outputs,
  cases: [
    {
      id: 'empty Ring 1',
      level: 99,
      mainSkill: 'Vortex',
      weaponSet: null,
      warnings: ['a "quoted" line'],
      changed: { Life: [100, 90], FullDPS: [null, 0] },
    },
    { id: 'refused another root', state: { mode: 'LIST', message: 'no root' } },
  ],
  writesRefused: 0,
});

describe('differences', () => {
  it('takes a number within 1e-9 of the larger one and names one beyond it', () => {
    const want = expected({ Life: 1_000_000_000 });
    expect(differences(want, expected({ Life: 1_000_000_000.5 }))).toEqual([]);
    expect(differences(want, expected({ Life: 1_000_000_002 }))).toEqual([
      'outputs / Life: expected 1000000000, measured 1000000002',
    ]);
  });

  it('tells a missing output from a 0, an infinite one from a number, and names an output that appeared', () => {
    expect(
      differences(
        expected({ FullDPS: 0, ChaosMaximumHitTaken: 'inf' }),
        expected({ ChaosMaximumHitTaken: 5000, Spirit: 10 }),
      ),
    ).toEqual([
      'outputs / FullDPS: expected 0, measured missing',
      'outputs / ChaosMaximumHitTaken: expected "inf", measured 5000',
      'outputs / Spirit: expected missing, measured 10',
    ]);
  });

  it('sees a warning that went away and an output a case no longer changes', () => {
    const now = expected({ Life: 1 });
    const actual = {
      ...now,
      cases: [{ ...now.cases[0], warnings: [], changed: { FullDPS: [null, 0] } }, now.cases[1]],
    };
    expect(differences(now, ExpectedSchema.parse(actual))).toEqual([
      'cases / 0 / warnings / 0: expected "a \\"quoted\\" line", measured missing',
      'cases / 0 / changed / Life / 0: expected 100, measured missing',
      'cases / 0 / changed / Life / 1: expected 90, measured missing',
      'cases / 0 / warnings: expected missing, measured "empty"',
    ]);
  });
});

describe('a recorded popup', () => {
  it('is compared row by row and a lost row is a difference', () => {
    const life = [60, 'BASE', 'Life', 'Item', 'Corpus Loop', '', ''];
    const tree = ['BASE', 'Life', 'Tree', 'Thick Skin', '', 'Condition: Low Life'];
    const popup = (...rows: readonly (readonly unknown[])[]): Expected =>
      ExpectedSchema.parse({
        ...expected({ Life: 100 }),
        popups: { Life: [{ text: ['= 100'] }, { label: 'Total Base', rows }] },
      });
    const want = popup(life, [40, ...tree]);
    expect(differences(want, popup(life, [41, ...tree]))).toEqual([
      'popups / Life / 1 / rows / 1 / 0: expected 40, measured 41',
    ]);
    expect(differences(want, popup(life))).toEqual([
      'popups / Life / 1 / rows / 1 / 0: expected 40, measured missing',
      'popups / Life / 1 / rows / 1 / 1: expected "BASE", measured missing',
      'popups / Life / 1 / rows / 1 / 2: expected "Life", measured missing',
      'popups / Life / 1 / rows / 1 / 3: expected "Tree", measured missing',
      'popups / Life / 1 / rows / 1 / 4: expected "Thick Skin", measured missing',
      'popups / Life / 1 / rows / 1 / 5: expected "", measured missing',
      'popups / Life / 1 / rows / 1 / 6: expected "Condition: Low Life", measured missing',
    ]);
    expect(toFileText(want).split('\n')).toContain(
      '          [60,"BASE","Life","Item","Corpus Loop","",""],',
    );
  });
});

describe('toFileText', () => {
  it('writes one value per line, a pair on one line, and reads back as the same measurement', () => {
    const value = expected({ Life: 0.1 + 0.2, 'Gear:Ward': 3 });
    const text = toFileText(value);
    expect(text.split('\n')).toContain('    "Life": 0.30000000000000004,');
    expect(text.split('\n')).toContain('        "Life": [100,90],');
    expect(parseJson(text, ExpectedSchema, 'Expected')).toEqual({ ok: true, value });
  });
});
