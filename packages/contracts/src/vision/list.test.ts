// @layer unit. S39 R18, R26: the worth of a counted row, and the mark of the dearest row while some prices are still waited for and once they came.
import { describe, expect, it } from 'vitest';
import { ChaosSchema, DivineSchema } from '../common/amounts.ts';
import { listAnswerOf, rowWith } from './list.ts';
import type { VisionNamed, VisionRow } from './vision.ts';

const priced = (chaos: number): VisionNamed => ({
  name: 'Mind Rune',
  score: 100,
  price: { chaos: ChaosSchema.parse(chaos), divine: DivineSchema.parse(chaos / 200) },
  why: null,
  warnings: [],
});
const waiting = (): VisionNamed => ({ ...priced(0), price: null, ask: 'Rarity: Gem' });
const failed = (): VisionNamed => ({ ...priced(0), price: null, why: 'the search failed' });

const row = (item: VisionNamed | null, count = 1): VisionRow => {
  const bare = { text: 'x', box: { x: 0, y: 0, w: 9, h: 9 }, count, level: null, item: null };
  return item === null ? bare : rowWith(bare, item);
};
const list = (rows: readonly VisionRow[]) => listAnswerOf({ game: 'poe2', rows, isWhole: true });

describe('a list as its rows are priced', () => {
  it('a counted row carries the worth of all of it, and that worth is what is compared', () => {
    const answer = list([row(priced(5)), row(priced(2), 3)]);

    expect(answer.rows.map(({ item }) => item?.price?.stack)).toEqual([
      undefined,
      { size: 3, total: 6 },
    ]);
    expect(answer.best).toEqual({ row: 1, mark: 'best' });
  });

  it.each([
    ['a row still waits: a dearer one may come', { rows: [row(priced(5)), row(waiting())] }],
    ['a row was not read', { rows: [row(priced(5)), row(null)] }],
    ['the panel may be scrolled', { rows: [row(priced(5)), row(priced(1))], isWhole: false }],
  ])('%s: the mark is only of the rows read', (_what, read) => {
    expect(listAnswerOf({ game: 'poe2', isWhole: true, ...read }).best).toEqual({
      row: 0,
      mark: 'best of the rows read',
    });
  });

  it('a list nobody calls whole is only the rows read', () => {
    expect(listAnswerOf({ game: 'poe2', rows: [row(priced(5))] }).best).toEqual({
      row: 0,
      mark: 'best of the rows read',
    });
  });

  it('a price that came takes the mark, a row the trade site gave none for is counted', () => {
    expect(list([row(priced(5)), row(priced(9)), row(failed())])).toMatchObject({
      best: { row: 1, mark: 'best' },
      unpriced: 1,
    });
    expect(list([row(waiting()), row(failed())])).toMatchObject({ best: null, unpriced: 2 });
  });
});
