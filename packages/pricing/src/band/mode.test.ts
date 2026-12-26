// @layer unit. S4 Task 5 (R28): the mode by exact (amount, currency), its tie breaks and its floor.
import { CurrencyIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { modeOf, type ModeAsk } from './mode.ts';

const ask = (amount: number, currency: string, chaos: number): ModeAsk => ({
  amount,
  currency: CurrencyIdSchema.parse(currency),
  chaos,
});

describe('modeOf', () => {
  it('picks the highest count', () => {
    const kept = [
      ask(1, 'chaos', 1),
      ask(3, 'chaos', 3),
      ask(3, 'chaos', 3),
      ask(5, 'chaos', 5),
      ask(9, 'chaos', 9),
    ];
    expect(modeOf(kept)).toStrictEqual({ amount: 3, currency: 'chaos', count: 2, chaos: 3 });
  });

  it('breaks a count tie by the lower chaos, then by the first seen', () => {
    const cheaper = [
      ask(1, 'divine', 100),
      ask(1, 'divine', 100),
      ask(50, 'chaos', 50),
      ask(50, 'chaos', 50),
      ask(7, 'chaos', 7),
    ];
    expect(modeOf(cheaper)).toStrictEqual({ amount: 50, currency: 'chaos', count: 2, chaos: 50 });
    const firstSeen = [
      ask(2, 'exalted', 20),
      ask(20, 'chaos', 20),
      ask(20, 'chaos', 20),
      ask(2, 'exalted', 20),
      ask(7, 'chaos', 7),
    ];
    expect(modeOf(firstSeen)).toStrictEqual({
      amount: 2,
      currency: 'exalted',
      count: 2,
      chaos: 20,
    });
  });

  it('groups by exact amount and currency, so equal chaos in two currencies is two groups', () => {
    const kept = [
      ask(1, 'divine', 10),
      ask(10, 'chaos', 10),
      ask(4, 'chaos', 4),
      ask(5, 'chaos', 5),
      ask(6, 'chaos', 6),
    ];
    expect(modeOf(kept)).toBeNull();
  });

  it('is null below a count of 2 and on an insufficient page', () => {
    expect(
      modeOf([
        ask(1, 'chaos', 1),
        ask(2, 'chaos', 2),
        ask(3, 'chaos', 3),
        ask(4, 'chaos', 4),
        ask(5, 'chaos', 5),
      ]),
    ).toBeNull();
    expect(
      modeOf([ask(3, 'chaos', 3), ask(3, 'chaos', 3), ask(3, 'chaos', 3), ask(4, 'chaos', 4)]),
    ).toBeNull();
  });
});
