// @layer unit. The amounts of a card: the largest unit a price reaches with the smaller ones after it, by the run's own rates; with no conversion and for a frame without chaos amounts as the shown block has them.
import { ChaosSchema, type PriceAnswer, type Rates, type Shown } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { moneyOf, pricedIn, type Priced } from './money.ts';

const chaos = (n: number) => ChaosSchema.parse(n);
/** 1 divine = 40 chaos = 1200 exalted. */
const RATES = { divine: chaos(40), exalted: chaos(1 / 30) } as const satisfies Rates;

const text = ({ amount, unit, others }: Priced): string =>
  [`${String(amount)} ${unit}`, ...others.map((o) => `${String(o.amount)} ${o.unit}`)].join(' | ');

describe('pricedIn', () => {
  it('stands in the largest unit the price reaches, every smaller one after it, largest first', () => {
    expect([0.4, 0.99, 1, 3, 39.9, 40, 60].map((n) => text(pricedIn(chaos(n), RATES)))).toEqual([
      '12 exalted',
      '30 exalted',
      '1 chaos | 30 exalted',
      '3 chaos | 90 exalted',
      '40 chaos | 1200 exalted',
      '1 divine | 40 chaos | 1200 exalted',
      '1.5 divine | 60 chaos | 1800 exalted',
    ]);
  });

  it('turns the order by itself where a chaos is worth less than an exalted', () => {
    const turned: Rates = { divine: chaos(400), exalted: chaos(3) };

    expect([0.5, 2, 120, 600].map((n) => text(pricedIn(chaos(n), turned)))).toEqual([
      '0.5 chaos',
      '2 chaos',
      '40 exalted | 120 chaos',
      '1.5 divine | 200 exalted | 600 chaos',
    ]);
  });

  it('leaves a unit with no rate out', () => {
    expect([0.4, 60].map((n) => text(pricedIn(chaos(n), { divine: chaos(40) })))).toEqual([
      '0.4 chaos',
      '1.5 divine | 60 chaos',
    ]);
  });

  it('a price under every unit stands in the smallest, never 0 unless it is 0', () => {
    expect([0.01, 0.0001, 0].map((n) => text(pricedIn(chaos(n), RATES)))).toEqual([
      '0.3 exalted',
      '0.1 exalted',
      '0 exalted',
    ]);
  });

  it('a bracket has three digits that count, the headline its own', () => {
    expect(text(pricedIn(chaos(296.71 * 40), RATES))).toBe(
      '296.7 divine | 11900 chaos | 356000 exalted',
    );
    expect(text(pricedIn(chaos(1234.6), { divine: chaos(5000), exalted: chaos(0.5) }))).toBe(
      '1235 chaos | 2470 exalted',
    );
  });

  it('every bracket is at least 1 and within 5 % of the price, at any price and rates', () => {
    const amount = fc.double({ min: 0.001, max: 1e6, noNaN: true });
    const rate = fc.double({ min: 0.001, max: 1e4, noNaN: true });

    fc.assert(
      fc.property(amount, rate, rate, (price, divine, exalted) => {
        const per = { divine, chaos: 1, exalted };
        const { others } = pricedIn(chaos(price), {
          divine: chaos(divine),
          exalted: chaos(exalted),
        });
        for (const other of others) {
          expect(other.amount).toBeGreaterThanOrEqual(1);
          expect(Math.abs((other.amount * per[other.unit]) / price - 1)).toBeLessThan(0.05);
        }
      }),
    );
  });
});

const SHOWN = {
  unit: 'exalted',
  price: 45,
  band: { low: 45, high: 90 },
  info: null,
  alt: { amount: 0.1, unit: 'divine' },
} as const satisfies Shown;

/** The members of an answer the card's amounts come from. */
const answerOf = (
  over: Partial<PriceAnswer>,
): Pick<PriceAnswer, 'price' | 'band' | 'rates' | 'stack'> => ({
  price: { amount: chaos(1.5), currency: 'chaos' },
  band: { low: chaos(1.5), high: chaos(3) },
  rates: RATES,
  ...over,
});

describe('moneyOf', () => {
  it("a PoE2 answer's band stands in the headline's unit", () => {
    const money = moneyOf(SHOWN, { answer: answerOf({}), progress: null });

    expect(money?.headline).toEqual({
      ...{ amount: 1.5, unit: 'chaos', under: false },
      others: [{ amount: 45, unit: 'exalted' }],
    });
    expect(money?.band).toEqual({ low: 1.5, high: 3, unit: 'chaos', waits: false });
    expect(money?.each).toBeNull();
  });

  it("a stack's total goes by the total's size, the price of one and its band by its own", () => {
    const stacked = { ...SHOWN, stack: { size: 40, total: 1800 } };
    const money = moneyOf(stacked, {
      answer: answerOf({ stack: { size: 40, total: chaos(60) } }),
      progress: null,
    });

    expect(money && text(money.headline)).toBe('1.5 divine | 60 chaos | 1800 exalted');
    expect(money?.each && text(money.each)).toBe('1.5 chaos | 45 exalted');
    expect(money?.band?.unit).toBe('chaos');
  });

  it('the first guess and the answer of one price are the same amounts', () => {
    const answer = answerOf({});
    const guess = {
      ...SHOWN,
      info: null,
      chaos: { price: chaos(1.5), band: { low: chaos(1.5), high: chaos(3) }, rates: RATES },
    };

    expect(moneyOf(guess, { answer: null, progress: { provisional: guess } })).toEqual(
      moneyOf(SHOWN, { answer, progress: null }),
    );
  });

  it('no conversion and a frame without chaos amounts keep the shown unit and its one other', () => {
    const shown = { ...SHOWN, info: null };
    const asShown = {
      headline: { amount: 45, unit: 'exalted', under: false, others: [SHOWN.alt] },
      each: null,
      band: { low: 45, high: 90, unit: 'exalted', waits: false },
      asks: null,
      converted: false,
    };

    expect(moneyOf(shown, null)).toEqual(asShown);
    expect(moneyOf(shown, { answer: null, progress: { provisional: shown } })).toEqual(asShown);
  });

  it('no price has no amounts', () => {
    expect(
      moneyOf({ ...SHOWN, price: null }, { answer: answerOf({ price: null }), progress: null }),
    ).toBeNull();
  });
});
