// @layer unit. S6 R54: which records of EE2's item table give its poe.ninja row the mark and its title.
import { describe, expect, it } from 'vitest';
import { linesVaryTip } from './lines-vary.ts';

const TIP =
  'poe.ninja has one price for all copies. The lines differ, so a copy can cost less or far more.';

describe('linesVaryTip', () => {
  it.each([
    { refName: 'Prism of Belief', unique: { fixedStats: [] }, tip: TIP },
    { refName: 'Mageblood', unique: {}, tip: TIP },
    { refName: 'Headhunter', unique: {}, tip: undefined },
    { refName: "Runeseeker's Call", unique: { fixedStats: ['a', 'b'] }, tip: undefined },
    { refName: 'Chaos Orb', unique: undefined, tip: undefined },
  ])('$refName', ({ refName, unique, tip }) => {
    expect(linesVaryTip({ refName, unique })).toBe(tip);
  });
});
