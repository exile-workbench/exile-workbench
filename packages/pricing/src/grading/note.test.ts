// @layer unit. S18 R18: the seller note's ask in an item text.
import { describe, expect, it } from 'vitest';
import { noteAsk } from './note.ts';

const text = (...lines: readonly string[]): string =>
  ['Item Class: Rings', 'Rarity: Rare', 'Doom Loop', 'Ruby Ring', '--------', ...lines].join(
    '\r\n',
  );

describe('noteAsk', () => {
  it('Note: ~b/o 3 divine and Note: ~price 1.5 exalted parse, a note of another form and a text with no Note line answer null, and the first Note line wins', () => {
    expect(noteAsk(text('Note: ~b/o 3 divine'))).toEqual({ amount: 3, currency: 'divine' });
    expect(noteAsk(text('Note: ~price 1.5 exalted'))).toEqual({ amount: 1.5, currency: 'exalted' });
    expect(noteAsk(text('Note: ask me'))).toBeNull();
    expect(noteAsk(text('+30% to Fire Resistance'))).toBeNull();
    expect(noteAsk(text('Note: ~price 2 chaos', 'Note: ~b/o 9 divine'))).toEqual({
      amount: 2,
      currency: 'chaos',
    });
    expect(noteAsk(text('Note: other', 'Note: ~b/o 9 divine'))).toBeNull();
  });
});
