// @layer unit. S41 R39: the worst rolls against the table and EE2's own stats: every counted modifier stands in the list once, its search finds it and no other modifier, and the number of dangers without a figure is the table's.
import { describe, expect, it } from 'vitest';
import { areaStats } from './area-stats.testkit.ts';
import { readModifiers, wordingOf } from './lines.ts';
import { treatmentOf, wordings } from './table.ts';
import { DANGERS_WITHOUT_NUMBER, WORST_ROLLS } from './worst-rolls.ts';

const kindOf = (stat: readonly string[]): string | undefined => treatmentOf(stat[0] ?? '')?.kind;

/** The copy's own words of the bonus stand for EE2's. */
const asCopied = (wording: string): string =>
  wording === 'Monsters have #% Critical Damage Bonus'
    ? '#% to Monster Critical Damage Bonus'
    : wording;

describe('the worst rolls of a waystone', () => {
  it('hold every stat the table counts once, each line with something to set in PoB', () => {
    const lines = WORST_ROLLS.flatMap((roll) => roll.lines);
    const listed = lines.map(wordingOf);
    const counted = areaStats().filter((stat) => kindOf(stat) === 'sets');
    const times = counted.map(
      (stat) => listed.filter((wording) => stat.map(asCopied).includes(wording)).length,
    );

    expect(readModifiers(lines).filter(({ kind }) => kind !== 'sets')).toEqual([]);
    expect(times).toEqual(counted.map(() => 1));
    expect(listed).toHaveLength(counted.length);
  });

  it('are each found by their search, and no other wording of a waystone is', () => {
    const found = WORST_ROLLS.map(({ search }) =>
      wordings().filter((wording) => new RegExp(search, 'iu').test(wording)),
    );

    expect(found).toEqual(WORST_ROLLS.map(({ lines }) => [wordingOf(lines[0])]));
  });

  it('leave out as many dangers as the table has no number for, the two thresholds being one', () => {
    const silent = areaStats().filter((stat) => kindOf(stat) === 'not-measured');
    const thresholds = silent.filter((stat) => /(?:Ailment|Stun) Threshold$/u.test(stat[0] ?? ''));

    expect(thresholds).toHaveLength(2);
    expect(DANGERS_WITHOUT_NUMBER).toBe(silent.length - 1);
  });
});
