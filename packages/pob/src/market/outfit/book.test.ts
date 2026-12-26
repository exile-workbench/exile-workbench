// @layer unit. What is answered of the measured sets while other states of the build are still to be measured, and after it.
import { DivineSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { valueOf } from '../../answers/value.ts';
import { NO_NUMBERS } from '../../measure/measure.ts';
import type { MeasuredRow, Row } from '../../measure/row.ts';
import { wearing } from '../slot.testkit.ts';
import { SetBook } from './book.ts';
import { item } from './sets.testkit.ts';
import { SetState } from './states.ts';

const row = (score: number): MeasuredRow => ({
  ...{ ...NO_NUMBERS, name: 'a set', changes: [], marks: [] },
  ...{ status: 'measured', reason: null, score },
});

const lateRow = (): Row => ({
  ...{ ...NO_NUMBERS, name: 'a set', changes: [], marks: [], status: 'not-measured' },
  reason: { code: 'engine-timeout', message: 'over 60 s' },
});

const DOWN = 'the banner is down';
const bookOf = (
  states: readonly string[],
  stats: ConstructorParameters<typeof SetBook>[0]['ruler']['stats'] = [],
): SetBook => {
  const base = wearing([]);
  return new SetBook({
    ask: { hold: [], later: false, budget: DivineSchema.parse(3), top: 3 },
    ...{ base, control: row(0), ruler: { stats } },
    states: states.map(
      (name) =>
        new SetState({ state: { name, changes: [] }, row: row(0), base, hold: [], later: false }),
    ),
  });
};

describe('the sets of a run', () => {
  const [belt, gloves] = [[item('Belt', 'good')], [item('Gloves', 'fair')]];

  it('wait for the other states, and are answered once they held there', () => {
    const book = bookOf([DOWN]);
    expect(book.isWaiting()).toBe(false);

    const set = book.keep(belt, row(0.5));
    expect(book.chosen()).toEqual([]);
    expect(book.isWaiting()).toBe(true);
    expect(book.unproven()).toEqual([set]);

    book.tell(set, [{ name: DOWN, figures: [], broken: [] }]);
    expect(book.chosen().map(({ set: { items } }) => items)).toEqual([belt]);
    expect([book.isWaiting(), book.unproven()]).toEqual([false, []]);
  });

  it('give way to the next one when they break something there, which holds back no step of the order', () => {
    const book = bookOf([DOWN]);
    const [best, next] = [book.keep(belt, row(0.5)), book.keep(gloves, row(0.4))];

    book.tell(best, [{ name: DOWN, figures: [], broken: [{ what: 'Life', text: 'Life is 1' }] }]);

    expect(book.unproven()).toEqual([next]);
    const told = book.known().find(({ items }) => items === belt);
    expect(told?.broken.map(({ text }) => text)).toEqual([`Life is 1 with ${DOWN}`]);
    expect(told === undefined ? null : book.isStep(told)).toBe(true);
  });

  it('tell what a hit pool would add without its limit, and the limit', () => {
    const pool = { stat: 'TotalEHP', label: 'Effective hit pool', weight: 0.5 } as const;
    const book = bookOf([], [{ ...pool, lessIsBetter: false, gainAtMost: 1 }]);
    const column = { ...pool, from: valueOf(100), to: valueOf(500), relative: 4 } as const;

    const set = book.keep(belt, { ...row(0.5), columns: [{ ...column, baseIsZero: false }] });

    expect([book.caps, set.pools]).toEqual([[0.5], [2]]);
  });

  it('leave out one that came back with no numbers', () => {
    const book = bookOf([]);

    const late = book.keep(belt, lateRow());

    expect(late).toMatchObject({ score: null, broken: [{ text: 'over 60 s' }] });
    expect(book.isStep(late)).toBe(false);
    expect([book.chosen(), book.isWaiting()]).toEqual([[], false]);
  });
});
