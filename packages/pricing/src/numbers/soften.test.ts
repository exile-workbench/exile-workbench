// @layer unit. S4 Task 3 (R13, AC17): softened against the old ladder's 40 softenMin vectors, and the step tables.
import { describe, expect, it } from 'vitest';
import { loadLadderPure } from '../testing/old-pricer/ladder-pure.ts';
import { softened, softenSteps, type SoftenPath } from './soften.ts';

const softenSection = () => {
  const section = loadLadderPure().sections.find((s) => s.section === 'softenMin');
  if (section?.section !== 'softenMin') {
    throw new Error('ladder-pure.json has no softenMin section');
  }
  return section;
};

describe('softened', () => {
  it('the 40 softenMin vectors of ladder-pure.json answer with ===', () => {
    const { cases } = softenSection();
    expect(cases).toHaveLength(40);
    const misses = cases
      .map((c) => ({ name: c.name, expected: c.expected, actual: softened(c) }))
      .filter((r) => !Object.is(r.actual, r.expected));
    expect(misses).toEqual([]);
  });

  it('step 0 is presence only and answers null, also for a min of 0 and a negative min', () => {
    expect(softened({ min: 10, dp: false, step: 0 })).toBeNull();
    expect(softened({ min: 0, dp: true, step: 0 })).toBeNull();
    expect(softened({ min: -20, dp: false, step: 0 })).toBeNull();
  });

  it('a negative min softens outward with 2 - step, an integer roll floors to a whole number', () => {
    expect(softened({ min: -20, dp: false, step: 0.5 })).toBe(-30);
    expect(softened({ min: -21, dp: false, step: 0.85 })).toBe(-25);
    expect(softened({ min: 21, dp: false, step: 0.85 })).toBe(17);
  });

  it('a decimal roll floors to two places', () => {
    expect(String(softened({ min: 1.37, dp: true, step: 0.85 }))).toBe('1.16');
    expect(String(softened({ min: 1.37, dp: false, step: 0.85 }))).toBe('1');
  });
});

describe('soften steps', () => {
  it('each dial path reads its Constants row, equal to the fixture constants', () => {
    const { constants } = softenSection();
    const byPath: Record<SoftenPath, readonly number[]> = {
      empty: constants.stepsEmpty,
      thin: constants.stepsThin,
      identity: constants.stepsIdentity,
    };
    for (const path of ['empty', 'thin', 'identity'] as const) {
      expect(softenSteps(path)).toEqual(byPath[path]);
    }
  });
});
