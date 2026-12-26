// @layer e2e. S42 AC6, AC30 in PoE2: the rows of `upgrades` on a real PoB against `try` on their handles, and the queries of two engines. The market is recorded: no request leaves.
import { describe, expect, it } from 'vitest';
import { onMarket, worthOf } from './market-parts.testkit.ts';

const seen = onMarket('poe2');

describe('a printed row', () => {
  it('equals try on its handle, with carry its second column', () => {
    const { rows } = seen();
    expect(rows.map(({ slot }) => slot)).toEqual([
      'Ring 1',
      'Ring 1',
      'Gloves',
      'Gloves',
      'Amulet',
    ]);
    expect(rows.map(({ tried }) => worthOf(tried))).toEqual(
      rows.map(({ first }) => worthOf(first)),
    );
    expect(rows.map(({ carried }) => worthOf(carried))).toEqual(
      rows.map(({ second }) => worthOf(second)),
    );
  });

  it('holds the numbers of the build that `change` makes of it', () => {
    expect(seen().rows.flatMap(({ wrong }) => wrong)).toEqual([]);
  });

  // PoB adds equal runes up: their one line is left behind whole when one of them goes over.
  it('moves one of two equal runes into one socket, and the anoint', () => {
    const runes = ['rune: 1 of 2 Greater Glacial Rune'];
    const anoint = ['anoint: Allocates Gem Enthusiast'];
    expect(seen().rows.map(({ moved }) => moved)).toEqual([[], [], runes, runes, anoint]);
    expect(seen().rows.map(({ stayed }) => stayed)).toEqual([[], [], runes, runes, []]);
    const gloves = seen().rows.filter(({ slot }) => slot === 'Gloves');
    expect(gloves.map(({ second }) => second.moved)).not.toEqual(
      gloves.map(({ first }) => first.moved),
    );
  });
});

describe('a slot weighed on two engines', () => {
  it('gives byte-equal queries', () => {
    expect(seen().queries[0]).toContain('"weight":');
    expect(seen().again).toEqual(seen().queries);
  });
});
