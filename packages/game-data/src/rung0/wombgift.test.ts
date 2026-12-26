// @layer unit. S19 R7: a Wombgift's own exact filters (base, item level minimum, no rarity, no category), and its refusal when the copy has no item level.
import { describe, expect, it } from 'vitest';
import { wombgiftFilters } from './wombgift.ts';

const BANDED = [
  'Item Class: Wombgifts',
  'Rarity: Normal',
  'Banded Wombgift',
  '--------',
  'Requires 2 Hiveblood',
  '--------',
  'Item Level: 67',
  '--------',
  'Right click to open this Wombgift at the Hive.',
].join('\n');

const NO_LEVEL = BANDED.split('\n')
  .filter((l) => !l.startsWith('Item Level:'))
  .join('\n');

describe('wombgift filters', () => {
  it("the filters carry baseType and baseTypeTrade equal to the refName, itemLevel min the copy's value, identified, no rarity and no category, and a copy with no Item Level line refuses not-ported item kind not ported: Wombgifts without an item level", () => {
    const built = wombgiftFilters('Banded Wombgift', BANDED);
    if (!built.ok) {
      throw new Error(built.error.error);
    }
    const f = built.value;
    expect(f.searchExact.baseType).toBe('Banded Wombgift');
    expect(f.searchExact.baseTypeTrade).toBe('Banded Wombgift');
    expect(f.searchExact.category).toBeNull();
    expect(f.searchRelaxed).toBeNull();
    expect(f.rarity).toBeNull();
    expect(f.unidentified).toEqual({ value: false, disabled: false });
    expect(f.itemLevel).toEqual({ value: 67, max: null, disabled: false });

    expect(wombgiftFilters('Banded Wombgift', NO_LEVEL)).toEqual({
      ok: false,
      error: {
        reason: 'not-ported',
        error: 'item kind not ported: Wombgifts without an item level',
      },
    });
    expect(
      wombgiftFilters('Banded Wombgift', BANDED.replace('Item Level: 67', 'Item Level: 0')),
    ).toEqual(wombgiftFilters('Banded Wombgift', NO_LEVEL));
  });

  it('an Item Level value with spaces around it is read as the integer, a CRLF copy as the LF one', () => {
    expect(
      wombgiftFilters('Banded Wombgift', BANDED.replace('Item Level: 67', 'Item Level: 67 ')),
    ).toEqual(wombgiftFilters('Banded Wombgift', BANDED));
    expect(
      wombgiftFilters('Banded Wombgift', BANDED.replace('Item Level: 67', 'Item Level:  67')),
    ).toEqual(wombgiftFilters('Banded Wombgift', BANDED));
    expect(wombgiftFilters('Banded Wombgift', BANDED.replaceAll('\n', '\r\n'))).toEqual(
      wombgiftFilters('Banded Wombgift', BANDED),
    );
    expect(wombgiftFilters('Banded Wombgift', BANDED).ok).toBe(true);
  });
});
