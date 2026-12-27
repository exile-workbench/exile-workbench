// @layer unit. The worth of a counted row, and the mark of the dearest row while some prices are still waited for and once they came.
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

const row = (item: VisionNamed | null, count: number | null = 1): VisionRow => {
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
    ['a count was not read', { rows: [row(priced(5)), row(priced(1), null)] }],
    ['the panel may be scrolled', { rows: [row(priced(5)), row(priced(1))], isWhole: false }],
    ['a row of the panel is missing', { rows: [row(priced(5)), row(priced(1))], missing: 1 }],
  ])('%s: the mark is only of the rows read', (_what, read) => {
    expect(listAnswerOf({ game: 'poe2', isWhole: true, ...read }).best).toEqual({
      row: 0,
      mark: 'best of the rows read',
    });
  });

  it('the missing rows stay told when the list is made again, and no list is whole with one', () => {
    const answer = listAnswerOf({
      game: 'poe2',
      rows: [row(priced(5))],
      isWhole: true,
      missing: 2,
    });

    expect(answer).toMatchObject({ isWhole: false, missing: 2 });
    expect(listAnswerOf(answer)).toEqual(answer);
    expect(list([row(priced(5))])).not.toHaveProperty('missing');
  });

  it('a row whose count was not read carries the price of one', () => {
    expect(row(priced(5), null).item?.price).toEqual({ chaos: 5, divine: 0.025 });
  });

  it('a reward that is no single item was read: the mark is the best, the row has no price', () => {
    const noItem: VisionRow = { ...row(null), count: null, noItem: true };

    expect(list([row(priced(5)), noItem])).toMatchObject({
      best: { row: 0, mark: 'best' },
      unpriced: 1,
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
