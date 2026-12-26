// @layer unit. S19 Task 2: the pricing barrel exports preflight, the refusal check Task 11 calls across the package boundary.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { preflight, type PricingInput, type RateTable } from '@exile-workbench/pricing';
import { describe, expect, it } from 'vitest';

const noRates = (): RateTable => ({
  rateOf: () => null,
  from: { source: 'held', downloadedMs: 0, bodySha256: '0'.repeat(64) },
});

const ringInput = (): PricingInput => ({
  game: 'poe2',
  league: LeagueIdSchema.parse('Standard'),
  mode: 'ladder',
  fallbackWithoutStats: false,
  item: {
    rarity: 'Rare',
    category: 'Ring',
    itemClass: 'Rings',
    name: null,
    baseType: 'Ruby Ring',
    stackSize: null,
  },
  filters: {
    searchExact: {
      name: null,
      nameTrade: null,
      baseType: null,
      baseTypeTrade: null,
      category: 'Ring',
      disabled: false,
    },
    searchRelaxed: null,
    rarity: 'nonunique',
    itemLevel: null,
    quality: null,
    augmentSockets: null,
    mapTier: null,
    unidentified: { value: false, disabled: false },
    corrupted: { value: false, exact: false },
    mirrored: null,
    fractured: null,
  },
  trade: { collapse: 'api', currency: null, listed: null },
  stats: [
    {
      tradeIds: ['explicit.stat_3299347043'],
      text: 'explicit.stat_3299347043',
      statRef: '+# to maximum Life',
      tag: 'explicit',
      roll: { min: 50, max: null, dp: false, tradeInvert: false, goodness: 0.5 },
      option: null,
      sourceTiers: [1],
      hidden: false,
      disabled: false,
    },
  ],
  excludeListingIds: [],
  exchange: null,
});

describe('pricing barrel', () => {
  it('preflight resolves from @exile-workbench/pricing and refuses rate-missing with no rates', () => {
    const result = preflight(ringInput(), { rates: noRates(), storeWritable: true });

    expect(result).toEqual({
      ok: false,
      error: {
        kind: 'no-rates',
        error: 'no fresh poe2 rates (divine, exalted): the run has no positive rate for them',
        retryAfterMs: null,
        spend: { searches: 0, fetches: 0 },
        steps: [],
      },
    });
  });
});
