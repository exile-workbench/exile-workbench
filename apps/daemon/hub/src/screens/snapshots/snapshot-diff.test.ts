// @layer unit. S31 AC7, R7: the diff of two snapshots by (name, type line), an unpriced item's change unknown.
import { describe, expect, it } from 'vitest';
import { diffSnapshots, type StashItem } from './snapshot-diff.ts';

const item = (over: Partial<StashItem>): StashItem => ({
  tabId: 't',
  itemId: 'i',
  typeLine: 'Chaos Orb',
  baseType: 'Chaos Orb',
  name: '',
  frameType: 5,
  stackSize: null,
  ilvl: null,
  unitChaos: 1,
  matchKind: 'exact',
  ...over,
});

const divine = (stackSize: number, unitChaos: number | null = 200): StashItem =>
  item({ typeLine: 'Divine Orb', stackSize, unitChaos });
const headhunter = (): StashItem =>
  item({ name: 'Headhunter', typeLine: 'Leather Belt', frameType: 3, unitChaos: 9000 });

describe('snapshot diff', () => {
  it('two complete fixture snapshots differing by 2 Divine Orbs and one unique list exactly those two keys sorted by absolute chaos change with every unchanged key hidden', () => {
    const earlier = [divine(3), item({ stackSize: 40 }), item({ itemId: 'j', stackSize: 10 })];
    const later = [divine(5), item({ stackSize: 50 }), headhunter()];
    expect(diffSnapshots(earlier, later)).toEqual([
      { name: 'Headhunter', typeLine: 'Leather Belt', count: 1, chaos: 9000, approx: false },
      { name: '', typeLine: 'Divine Orb', count: 2, chaos: 400, approx: false },
    ]);
    expect(diffSnapshots(later, earlier).map((r) => [r.count, r.chaos])).toEqual([
      [-1, -9000],
      [-2, -400],
    ]);
  });

  it('a unique with the same name over another type line is its own key', () => {
    const other = { ...headhunter(), typeLine: 'Heavy Belt' };
    expect(diffSnapshots([headhunter()], [other])).toHaveLength(2);
  });

  it('a moved price with the same count is a change, a sum of fractions is none', () => {
    expect(diffSnapshots([divine(1, 200)], [divine(1, 210)])).toMatchObject([
      { count: 0, chaos: 10 },
    ]);
    const tenths = [0, 1, 2].map((i) => item({ itemId: String(i), unitChaos: 0.1 }));
    expect(diffSnapshots(tenths, [item({ stackSize: 3, unitChaos: 0.1 })])).toEqual([]);
  });

  it('an unpriced item reads an unknown change, after every known one, and the same unpriced count none', () => {
    const rare = (n: number): StashItem =>
      item({ typeLine: 'Boots', stackSize: n, unitChaos: null, matchKind: 'none' });
    expect(diffSnapshots([rare(1), divine(1)], [rare(2), divine(2)])).toEqual([
      { name: '', typeLine: 'Divine Orb', count: 1, chaos: 200, approx: false },
      { name: '', typeLine: 'Boots', count: 1, chaos: null, approx: false },
    ]);
    expect(diffSnapshots([rare(1)], [rare(1)])).toEqual([]);
    expect(diffSnapshots([divine(1)], [divine(1, null)])).toMatchObject([
      { count: 0, chaos: null },
    ]);
  });

  it('an approximate price on either side marks the key', () => {
    const approx = { ...divine(2), matchKind: 'approx' as const };
    expect(diffSnapshots([approx], [divine(3)])).toMatchObject([{ approx: true }]);
    expect(diffSnapshots([divine(3)], [approx])).toMatchObject([{ approx: true }]);
  });
});
