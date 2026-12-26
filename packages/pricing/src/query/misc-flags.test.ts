// @layer unit. S4 Task 7 (R5, R6, AC9): the misc flags of a search body, `Poe2TradeRequest.cs:212-251`.
import { describe, expect, it } from 'vitest';
import { miscFilters, type ItemState } from './misc-flags.ts';

const rare = (over: Partial<ItemState> = {}): ItemState => ({
  rarity: 'nonunique',
  unidentified: { value: false, disabled: false },
  corrupted: { value: false, exact: false },
  mirrored: null,
  fractured: null,
  ...over,
});

describe('misc flags', () => {
  it('a clean rare, a corrupted rare and a corrupted exact rare carry corrupted false, none and true with mirrored false and sanctified false, false and none, a mirrored filter writes false iff disabled and a unique with none writes no mirrored member', () => {
    const clean = miscFilters(rare());
    const corrupted = miscFilters(rare({ corrupted: { value: true, exact: false } }));
    const corruptedExact = miscFilters(rare({ corrupted: { value: true, exact: true } }));

    expect(clean['corrupted']).toEqual({ option: 'false' });
    expect(corrupted).not.toHaveProperty('corrupted');
    expect(corruptedExact['corrupted']).toEqual({ option: 'true' });

    for (const body of [clean, corrupted, corruptedExact]) {
      expect(body['mirrored']).toEqual({ option: 'false' });
    }

    expect(clean['sanctified']).toEqual({ option: 'false' });
    expect(corrupted).not.toHaveProperty('sanctified');
    expect(corruptedExact['sanctified']).toEqual({ option: 'false' });

    expect(miscFilters(rare({ mirrored: { disabled: true } }))['mirrored']).toEqual({
      option: 'false',
    });
    expect(miscFilters(rare({ mirrored: { disabled: false } }))).not.toHaveProperty('mirrored');
    expect(
      miscFilters(rare({ rarity: 'unique', mirrored: { disabled: true } }))['mirrored'],
    ).toEqual({
      option: 'false',
    });

    const unique = miscFilters(rare({ rarity: 'unique' }));
    expect(unique).not.toHaveProperty('mirrored');
    expect(unique).not.toHaveProperty('sanctified');
  });

  it('writes identified first as the string of not unidentified, then corrupted, fractured_item, mirrored, sanctified', () => {
    const identified = miscFilters(rare({ fractured: false }));
    expect(Object.keys(identified)).toEqual([
      'identified',
      'corrupted',
      'fractured_item',
      'mirrored',
      'sanctified',
    ]);
    expect(identified['identified']).toEqual({ option: 'true' });
    expect(
      miscFilters(rare({ unidentified: { value: true, disabled: false } }))['identified'],
    ).toEqual({
      option: 'false',
    });
  });

  it('writes identified with the unidentified filter disabled too, as the string of not unidentified (R5, AC8)', () => {
    expect(
      miscFilters(rare({ unidentified: { value: true, disabled: true } }))['identified'],
    ).toEqual({ option: 'false' });
    expect(
      miscFilters(rare({ unidentified: { value: false, disabled: true } }))['identified'],
    ).toEqual({ option: 'true' });
  });

  it('an item that cannot be unidentified writes no identified member, its other flags stay (R5 amendment 13.12.2026)', () => {
    const { identified, ...others } = miscFilters(rare());
    expect(identified).toEqual({ option: 'true' });
    expect(miscFilters(rare({ neverUnidentified: true }))).toEqual(others);
  });

  it('a rare with no corrupted filter (a waystone) writes no corrupted member and keeps mirrored false and sanctified false (R6, D42)', () => {
    const waystone = miscFilters(rare({ rarity: 'magic', corrupted: null }));
    expect(waystone).not.toHaveProperty('corrupted');
    expect(waystone['mirrored']).toEqual({ option: 'false' });
    expect(waystone['sanctified']).toEqual({ option: 'false' });
  });

  it('a once-corrupted item writes twice_corrupted false right after corrupted, a twice-corrupted or clean item none (EE2 e131141f, pathofexile-trade.ts:812-822, D44)', () => {
    const once = miscFilters(rare({ corrupted: { value: true, exact: true, twice: false } }));
    const onceLoose = miscFilters(rare({ corrupted: { value: true, exact: false, twice: false } }));
    const twice = miscFilters(rare({ corrupted: { value: true, exact: true, twice: true } }));

    expect(Object.keys(once).slice(0, 3)).toEqual(['identified', 'corrupted', 'twice_corrupted']);
    expect(once['twice_corrupted']).toEqual({ option: 'false' });
    expect(onceLoose['twice_corrupted']).toEqual({ option: 'false' });
    expect(twice).not.toHaveProperty('twice_corrupted');
    expect(miscFilters(rare())).not.toHaveProperty('twice_corrupted');
  });

  it('writes fractured_item only as false and treats magic and normal as non-unique, a missing rarity as unique', () => {
    expect(miscFilters(rare({ fractured: true }))).not.toHaveProperty('fractured_item');
    expect(miscFilters(rare({ fractured: null }))).not.toHaveProperty('fractured_item');
    expect(miscFilters(rare({ fractured: false }))['fractured_item']).toEqual({ option: 'false' });
    for (const rarity of ['magic', 'normal']) {
      expect(miscFilters(rare({ rarity }))['sanctified']).toEqual({ option: 'false' });
    }
    expect(miscFilters(rare({ rarity: null }))).not.toHaveProperty('mirrored');
  });
});
