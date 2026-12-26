// @layer unit. S34 R4, AC4: a door's game is absent or poe1 = PoE1, poe2 = PoE2, any other value a 400, never a default.
import { describe, expect, it } from 'vitest';
import { gameOf } from './game.ts';

const refused = (text: string): unknown => ({
  ok: false,
  failure: { kind: 'bad-request', text },
});

describe('gameOf', () => {
  it("absent and poe1 are PoE1, poe2 is PoE2, poe3 answers 400 with the door's game text", () => {
    expect(gameOf(undefined, 'search')).toEqual({ ok: true, value: 'poe1' });
    expect(gameOf('poe1', 'search')).toEqual({ ok: true, value: 'poe1' });
    expect(gameOf('poe2', 'price')).toEqual({ ok: true, value: 'poe2' });
    expect(gameOf('poe3', 'ninja')).toEqual(
      refused('bad agent ninja prices: game must be "poe1" or "poe2", not "poe3"'),
    );
  });

  it('a JSON null, a case variant and a number are refused by value', () => {
    expect(gameOf(null, 'search')).toEqual(
      refused('bad agent search: game must be "poe1" or "poe2", not null'),
    );
    expect(gameOf('POE2', 'item-filters')).toEqual(
      refused('bad agent item: game must be "poe1" or "poe2", not "POE2"'),
    );
    expect(gameOf(2, 'rates')).toEqual(
      refused('bad agent rates: game must be "poe1" or "poe2", not 2'),
    );
  });
});
