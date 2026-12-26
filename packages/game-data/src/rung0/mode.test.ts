// @layer unit. S6 R16: the rung-0 mode as the old door chose it, the four exact paths, the waystone's fallback, the unidentified path (S19 R5) and the no-trade-id refusal.
import { describe, expect, it } from 'vitest';
import { chooseMode } from './mode.ts';

const RARE = {
  rarity: 'Rare',
  category: 'Ring',
  isUnidentified: false,
  refName: 'Prismatic Ring',
  isUnique: false,
  ladderKeptNone: false,
  noTradeId: [],
  waystoneRows: 0,
} as const;
const UNIQUE = {
  ...RARE,
  rarity: 'Unique',
  category: 'Belt',
  refName: 'Headhunter',
  isUnique: true,
} as const;
const WAYSTONE = {
  ...RARE,
  category: 'Map',
  refName: 'Waystone (Tier 15)',
  waystoneRows: 3,
} as const;

const exact = (path: string, { fallbackWithoutStats }: { fallbackWithoutStats: boolean }) => ({
  ok: true,
  value: { mode: 'exact', path, fallbackWithoutStats },
});
const LADDER = {
  ok: true,
  value: { mode: 'ladder', path: 'ladder', fallbackWithoutStats: false },
} as const;

describe('mode', () => {
  it('exact for an unidentified unique, an identified unique without a variable line, a waystone and a normal base, fallbackWithoutStats only on the waystone path with a property row, any other exact is the unidentified path, else ladder or no-trade-id', () => {
    // An unidentified unique its base resolved: one exact search.
    expect(chooseMode({ ...UNIQUE, isUnidentified: true })).toEqual(
      exact('unidentified-unique', { fallbackWithoutStats: false }),
    );
    // An identified unique whose ladder keeps no stat while every shown row has a trade2 id: by name and base.
    expect(chooseMode({ ...UNIQUE, ladderKeptNone: true })).toEqual(
      exact('unique-by-name', { fallbackWithoutStats: false }),
    );
    // A shown row with no trade2 id keeps the ladder's refusal.
    expect(chooseMode({ ...UNIQUE, ladderKeptNone: true, noTradeId: ['A roll'] })).toEqual({
      ok: false,
      error: { reason: 'no-trade-id', error: 'no trade2 id for: A roll' },
    });
    // An identified unique with a variable line is a ladder item.
    expect(chooseMode(UNIQUE)).toEqual(LADDER);

    // A waystone, identified or not, of any rarity: exact; the fallback only with a property row.
    expect(chooseMode(WAYSTONE)).toEqual(exact('waystone', { fallbackWithoutStats: true }));
    expect(chooseMode({ ...WAYSTONE, waystoneRows: 0 })).toEqual(
      exact('waystone', { fallbackWithoutStats: false }),
    );
    expect(chooseMode({ ...WAYSTONE, isUnidentified: true, waystoneRows: 0 })).toEqual(
      exact('waystone', { fallbackWithoutStats: false }),
    );
    expect(chooseMode({ ...WAYSTONE, rarity: 'Normal' })).toEqual(
      exact('waystone', { fallbackWithoutStats: true }),
    );
    expect(chooseMode({ ...WAYSTONE, rarity: 'Magic', ladderKeptNone: true })).toEqual(
      exact('waystone', { fallbackWithoutStats: true }),
    );

    // A normal base that is no waystone: exact by type and item level; a normal tablet keeps the ladder.
    expect(chooseMode({ ...RARE, rarity: 'Normal' })).toEqual(
      exact('base', { fallbackWithoutStats: false }),
    );
    expect(chooseMode({ ...RARE, rarity: 'Normal', waystoneRows: 2 })).toEqual(
      exact('base', { fallbackWithoutStats: false }),
    );
    expect(chooseMode({ ...RARE, rarity: 'Normal', category: 'TowerAugment' })).toEqual(LADDER);

    // Any other exact: an unidentified rare or magic item takes the unidentified path (S19 R5).
    expect(chooseMode({ ...RARE, isUnidentified: true })).toEqual(
      exact('unidentified', { fallbackWithoutStats: false }),
    );
    expect(chooseMode({ ...RARE, rarity: 'Magic', isUnidentified: true })).toEqual(
      exact('unidentified', { fallbackWithoutStats: false }),
    );

    // Otherwise the ladder, refused when a shown stat has no trade2 id, every text named.
    expect(chooseMode(RARE)).toEqual(LADDER);
    expect(chooseMode({ ...RARE, rarity: 'Magic' })).toEqual(LADDER);
    expect(chooseMode({ ...RARE, ladderKeptNone: true })).toEqual(LADDER);
    expect(chooseMode({ ...RARE, noTradeId: ['+1 to Odd', '2% more Odd'] })).toEqual({
      ok: false,
      error: { reason: 'no-trade-id', error: 'no trade2 id for: +1 to Odd; 2% more Odd' },
    });

    // No search at all is a broken invariant: the kind refusals run before the mode.
    expect(() => chooseMode({ ...RARE, rarity: 'Currency' })).toThrow(/no search for a Currency/);
  });
});
