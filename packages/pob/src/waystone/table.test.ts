// @layer unit. S41 R38, AC59: the table of waystone modifiers against EE2's own stats, so a modifier of a new league turns red here.
import { describe, expect, it } from 'vitest';
import { areaStats } from './area-stats.testkit.ts';
import { treatmentOf, wordings } from './table.ts';

describe('the table of waystone modifiers', () => {
  it('has a row for every wording of all 84 stats', () => {
    const stats = areaStats();

    expect(stats.flat().filter((wording) => treatmentOf(wording) === null)).toEqual([]);
    expect(stats).toHaveLength(84);
  });

  it('treats all wordings of one stat alike: 20 are counted, 26 have no number, 38 are loot', () => {
    const kinds = areaStats().map((stat) => [
      ...new Set(stat.map((wording) => treatmentOf(wording)?.kind)),
    ]);
    const countOf = (kind: string): number =>
      kinds.filter((each) => each.length === 1 && each[0] === kind).length;

    expect(['sets', 'not-measured', 'loot'].map(countOf)).toEqual([20, 26, 38]);
  });

  it('holds no wording twice, and none that EE2 does not know but the one of a copied item', () => {
    const known = new Set(areaStats().flat());
    const rows = wordings();

    expect(rows.filter((wording, at) => rows.indexOf(wording) !== at)).toEqual([]);
    expect(rows.filter((wording) => !known.has(wording))).toEqual([
      '#% to Monster Critical Damage Bonus',
    ]);
  });
});
