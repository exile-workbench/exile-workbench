// @layer unit. S15b R2 / AC3: itemSummaryOf answers the name over the type line, the base type, then the fallback, and the mod lines in their array order, never throwing.
import { describe, expect, it } from 'vitest';
import { itemSummaryOf } from './item-summary.ts';

describe('item summary', () => {
  it('name Grim Bite over Ultimate Leather answers that label and sub, an empty name answers the type line with sub null, baseType alone answers it, none or a non-object answers the fallback, and a string explicit line, a description implicit line and a number line answer the implicit then the explicit text', () => {
    expect(itemSummaryOf({ name: 'Grim Bite', typeLine: 'Ultimate Leather' }, 'id1')).toEqual({
      label: 'Grim Bite',
      sub: 'Ultimate Leather',
      mods: [],
    });
    expect(itemSummaryOf({ name: '', typeLine: 'Ultimate Leather' }, 'id1')).toEqual({
      label: 'Ultimate Leather',
      sub: null,
      mods: [],
    });
    expect(
      itemSummaryOf({ name: 'Ultimate Leather', typeLine: 'Ultimate Leather' }, 'id1'),
    ).toEqual({
      label: 'Ultimate Leather',
      sub: null,
      mods: [],
    });
    expect(itemSummaryOf({ baseType: 'Sapphire Ring' }, 'id1')).toEqual({
      label: 'Sapphire Ring',
      sub: null,
      mods: [],
    });
    expect(itemSummaryOf({}, 'id1')).toEqual({ label: 'id1', sub: null, mods: [] });
    expect(itemSummaryOf({ name: 7 }, 'id1')).toEqual({ label: 'id1', sub: null, mods: [] });
    for (const bad of [null, 'Grim Bite', 3, [{ name: 'x' }], undefined]) {
      expect(itemSummaryOf(bad, 'id1')).toEqual({ label: 'id1', sub: null, mods: [] });
    }
    expect(
      itemSummaryOf(
        {
          typeLine: 'Ultimate Leather',
          explicitMods: ['+42 to maximum Life', 5],
          implicitMods: [{ description: '+20% to Cold Resistance' }, { hash: 'x' }],
          craftedMods: 'not a list',
        },
        'id1',
      ),
    ).toEqual({
      label: 'Ultimate Leather',
      sub: null,
      mods: ['+20% to Cold Resistance', '+42 to maximum Life'],
    });
  });
});
