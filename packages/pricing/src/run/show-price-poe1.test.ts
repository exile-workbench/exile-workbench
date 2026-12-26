// @layer unit. S23 AC16 (R21): a PoE1 headline shows divine from the divine rate up (one decimal), else chaos, never
// exalted.
import { ChaosSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { showPrice, type ShowPriceRun } from './show-price.ts';

const runOf = (chaos: number): ShowPriceRun => ({
  price: { amount: ChaosSchema.parse(chaos), currency: 'chaos' },
  band: { low: ChaosSchema.parse(chaos * 0.9), high: ChaosSchema.parse(chaos * 1.1) },
  info: null,
  rates: { divine: ChaosSchema.parse(200), exalted: ChaosSchema.parse(1) },
  marketAsks: null,
  comparables: 0,
  outliersRemoved: 0,
  droppedMine: 0,
});

describe('showPrice poe1', () => {
  it('150 chaos at divine 200 answers 150 chaos', () => {
    const shown = showPrice(runOf(150), 'chaos', 'poe1');
    expect([shown.price, shown.unit]).toEqual([150, 'chaos']);
  });

  it('450 chaos answers 2.3 divine', () => {
    const shown = showPrice(runOf(450), 'chaos', 'poe1');
    expect([shown.price, shown.unit]).toEqual([2.3, 'divine']);
  });

  it('never exalted: a headline under 1 chaos asked in divine shows chaos', () => {
    const shown = showPrice(runOf(0.5), 'divine', 'poe1');
    expect([shown.price, shown.unit, shown.alt]).toEqual([0.5, 'chaos', undefined]);
  });
});
