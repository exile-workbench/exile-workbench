// @layer unit. provisionalOf prices one fetched page by the run's own rule, the second cheapest ask as the headline, or null.
import { ChaosSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { summarise } from '../band/summarise.ts';
import { listingOf, ratesOf } from '../testing/market.ts';
import { provisionalOf } from './provisional.ts';
import { showPrice } from './show-price.ts';

const NOW_MS = 1_789_732_800_000;
const FRESH = new Date(NOW_MS).toISOString();
const ME = 'Me#1';
const RATES = ratesOf({ divine: 400, exalted: 3 });
const CTX = { nowMs: NOW_MS, rates: RATES, ownAccounts: [ME], unitAsked: 'exalted' } as const;

const page = (
  count: number,
  over: { readonly account?: string; readonly currency?: string } = {},
) =>
  Array.from({ length: count }, (_, k) =>
    listingOf({
      id: `p${String(k).padStart(2, '0')}`,
      amount: 30 + k,
      currency: over.currency ?? 'exalted',
      indexed: FRESH,
      account: over.account ?? `Seller#${String(k)}`,
    }),
  );

describe('provisionalOf', () => {
  it('ten priced stranger asks answer showPrice over the second cheapest ask and the band with their chaos amounts and rates, and insufficient, bandless and own-only pages answer null', () => {
    const ten = page(10);
    const summary = summarise(ten, CTX);
    expect(summary.status).toBe('ok');
    const band = summary.band;
    if (band === null) {
      throw new Error('ten asks price a band');
    }
    const expected = showPrice(
      {
        price: { amount: ChaosSchema.parse(31 * 3), currency: 'chaos' },
        band: { low: ChaosSchema.parse(band.low), high: ChaosSchema.parse(band.high) },
        info: null,
        rates: { divine: ChaosSchema.parse(400), exalted: ChaosSchema.parse(3) },
        marketAsks: summary.marketAsks === null ? null : ChaosSchema.parse(summary.marketAsks),
        comparables: summary.comparables,
        outliersRemoved: summary.outliersRemoved,
        droppedMine: summary.droppedMine,
      },
      'exalted',
    );
    const provisional = provisionalOf(ten, CTX);
    expect(provisional).toEqual({
      ...expected,
      info: null,
      chaos: {
        price: 31 * 3,
        band,
        rates: { divine: 400, exalted: 3 },
        marketAsks: summary.marketAsks,
      },
    });
    expect(provisional?.price).toBe(expected.price);
    expect(provisional?.alt?.unit).toBe('divine');
    expect(provisional?.market?.comparables).toBe(10);

    // Too few comparables, asks in a currency with no rate (nothing priced, no band), only own asks.
    expect(provisionalOf(page(3), CTX)).toBeNull();
    expect(provisionalOf(page(10, { currency: 'mirror' }), CTX)).toBeNull();
    expect(provisionalOf(page(10, { account: ME }), CTX)).toBeNull();
  });
});
