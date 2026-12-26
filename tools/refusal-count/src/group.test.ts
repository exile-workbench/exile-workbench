// @layer unit. S19 R15: refused rows grouped by reason and the copy's Item Class and Rarity lines, newest group first.
import { describe, expect, it } from 'vitest';
import { NO_REASON, formatLine, groupRefused, type RefusedCheck } from './group.ts';

const RING =
  'Item Class: Rings\nRarity: Rare\nDoom Loop\nPrismatic Ring\n--------\nItem Level: 80\n';
const TABLET = 'Item Class: Tablet\r\nRarity: Unique\r\nThe Grand Project\r\nPrecursor Tablet\r\n';

// [id, ts, refusal, itemText]: a tuple keeps the table rows short.
const row = ([id, ts, refusal, itemText]: [
  number,
  number,
  string | null,
  string,
]): RefusedCheck => ({
  id,
  ts,
  refusal,
  itemText,
});

describe('group', () => {
  it("3 refused rows of two reasons print two lines with counts 2 and 1 newest group first, a row with an empty item text counts under kind ?, and the kind is the copy's Item Class and Rarity lines", () => {
    const lines = groupRefused([
      row([1, 100, 'unidentified', RING]),
      row([2, 300, 'unique tablet', TABLET]),
      row([3, 200, 'unidentified', RING]),
    ]);
    expect(lines).toEqual([
      { reason: 'unique tablet', kind: 'Tablet / Unique', count: 1, newestTs: 300 },
      { reason: 'unidentified', kind: 'Rings / Rare', count: 2, newestTs: 200 },
    ]);
    expect(lines.map(formatLine)).toEqual([
      '1  unique tablet  [Tablet / Unique]',
      '2  unidentified  [Rings / Rare]',
    ]);

    const unknown = groupRefused([row([4, 50, 'x', '']), row([5, 60, 'x', 'Prismatic Ring\n'])]);
    expect(unknown).toEqual([{ reason: 'x', kind: '?', count: 2, newestTs: 60 }]);
  });

  it('a null refusal groups under the fixed no-reason text', () => {
    expect(groupRefused([row([1, 10, null, RING])])).toEqual([
      { reason: NO_REASON, kind: 'Rings / Rare', count: 1, newestTs: 10 },
    ]);
  });

  it('one kind line alone keeps it and marks the other ?', () => {
    expect(groupRefused([row([1, 10, 'r', 'Rarity: Magic\nSapphire Ring\n'])])[0]?.kind).toBe(
      '? / Magic',
    );
  });

  it('ties on newestTs order by reason, then kind, by ordinal comparison', () => {
    const lines = groupRefused([
      row([1, 5, 'b', RING]),
      row([2, 5, 'a', TABLET]),
      row([3, 5, 'a', RING]),
      row([4, 5, 'B', RING]),
    ]);
    expect(lines.map((l) => `${l.reason}|${l.kind}`)).toEqual([
      'B|Rings / Rare',
      'a|Rings / Rare',
      'a|Tablet / Unique',
      'b|Rings / Rare',
    ]);
  });

  it('no rows answer no lines', () => {
    expect(groupRefused([])).toEqual([]);
  });
});
