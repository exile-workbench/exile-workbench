// @layer e2e. S42 AC6, AC30 in PoE1: the rows of `upgrades` on a real PoB against `try` on their handles, and the queries of two engines. The market is recorded: no request leaves.
import { describe, expect, it } from 'vitest';
import { onMarket, worthOf } from './market-parts.testkit.ts';

const seen = onMarket('poe1');

describe('a printed row in PoE1', () => {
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

  it('moves the anoint alone', () => {
    const anoint = ['anoint: Allocates Prodigal Perfection'];
    expect(seen().rows.map(({ moved }) => moved)).toEqual([[], [], [], [], anoint]);
  });
});

describe('a slot weighed on two engines in PoE1', () => {
  it('gives byte-equal queries', () => {
    expect(seen().queries[0]).toContain('"weight":');
    expect(seen().again).toEqual(seen().queries);
  });
});
