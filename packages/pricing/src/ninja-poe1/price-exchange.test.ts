// @layer unit. S23 AC23 (R28): an exchange-mode PoE1 record priced off the stored pass at 0 searches.
import { CurrencyIdSchema, LeagueIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { priceExchangePoe1, type Poe1Pass } from './price-exchange.ts';
import { poe1RatesOf } from './rates.ts';
import { splitDense } from './split.ts';

const NOW_MS = 1_800_000_000_000;
const FROM = { source: 'archived', downloadedMs: NOW_MS, bodySha256: 'b'.repeat(64) } as const;
const CTX = { nowMs: NOW_MS, league: LeagueIdSchema.parse('Mercenaries') } as const;

/** A synthetic compact pass (`"copies": "synthetic"`): Divine Orb 200, Orb of Alchemy 0.3, The Doctor 1500. */
const passOf = (): Poe1Pass => {
  const split = splitDense(
    JSON.stringify({
      itemOverviews: [
        {
          type: 'Currency',
          lines: [
            { name: 'Divine Orb', chaos: 200 },
            { name: 'Orb of Alchemy', chaos: 0.3 },
          ],
        },
        { type: 'DivinationCard', lines: [{ name: 'The Doctor', chaos: 1500 }] },
      ],
    }),
  );
  return { split, rates: poe1RatesOf(split, FROM), downloadedMs: NOW_MS };
};

describe('PoE1 exchange price', () => {
  it('a 10-stack of Orb of Alchemy at 0.3 answers ok, 3 chaos for the stack, basis exchange, 0 searches', () => {
    const record = {
      refName: 'Orb of Alchemy',
      tradeTag: CurrencyIdSchema.parse('alch'),
      stackSize: 10,
    };
    const priced = priceExchangePoe1(record, passOf(), CTX);
    expect(priced.ok ? priced.value : null).toMatchObject({
      status: 'ok',
      price: { amount: 0.3, currency: 'chaos' },
      stack: { size: 10, total: 3 },
      basis: 'exchange',
      spend: { searches: 0, fetches: 0 },
    });
  });

  it('a pass with no Exalted Orb line answers rates of divine alone, no exalted invented', () => {
    const record = { refName: 'The Doctor', tradeTag: null, stackSize: null };
    const priced = priceExchangePoe1(record, passOf(), CTX);
    expect(priced.ok ? priced.value.rates : null).toEqual({ divine: 200 });
  });

  it('The Doctor answers its card value', () => {
    const record = { refName: 'The Doctor', tradeTag: null, stackSize: null };
    const priced = priceExchangePoe1(record, passOf(), CTX);
    expect(priced.ok ? [priced.value.status, priced.value.price?.amount] : null).toEqual([
      'ok',
      1500,
    ]);
  });

  it('an item with no line answers no-market poe.ninja lists no <name> at 0 searches', () => {
    const record = { refName: 'Mirror Shard', tradeTag: null, stackSize: null };
    const priced = priceExchangePoe1(record, passOf(), CTX);
    expect(priced.ok ? priced.value : null).toMatchObject({
      status: 'no-market',
      price: null,
      warnings: ['poe.ninja lists no Mirror Shard'],
      spend: { searches: 0, fetches: 0 },
    });
  });
});
