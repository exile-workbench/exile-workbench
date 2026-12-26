// @layer unit. S8 Task 7 (R18, AC20): an ask in any priced currency to chaos, chaos before any lookup.
import { CurrencyIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { chaosValueOf } from './chaos-value.ts';
import type { RateTable } from './types.ts';

// AC20's numbers, compared with === (toBe).
const DIVINE_CHAOS = 10.67;
const TWO_DIVINES = 21.34;

const CHAOS = CurrencyIdSchema.parse('chaos');
const DIVINE = CurrencyIdSchema.parse('divine');
const REGAL = CurrencyIdSchema.parse('regal');

// A table that prices divine only (and chaos, by R17).
const divineOnly = (): RateTable => ({
  rateOf: (currency) => {
    if (currency === 'chaos') {
      return 1;
    }
    return currency === 'divine' ? DIVINE_CHAOS : null;
  },
  from: { source: 'archived', downloadedMs: 1000, bodySha256: 'a'.repeat(64) },
});

describe('chaos value', () => {
  it('(2, chaos, null) is 2, (2, divine, 10.67) is 21.34, an unpriced regal, 0, NaN and -1 are null', () => {
    expect(chaosValueOf(2, CHAOS, null)).toBe(2);
    expect(chaosValueOf(2, DIVINE, divineOnly())).toBe(TWO_DIVINES);
    expect(chaosValueOf(2, DIVINE, divineOnly())).toBe(2 * DIVINE_CHAOS);
    expect(chaosValueOf(2, REGAL, divineOnly())).toBeNull();
    for (const table of [null, divineOnly()]) {
      expect(chaosValueOf(0, CHAOS, table)).toBeNull();
      expect(chaosValueOf(Number.NaN, CHAOS, table)).toBeNull();
      expect(chaosValueOf(-1, CHAOS, table)).toBeNull();
      expect(chaosValueOf(Number.POSITIVE_INFINITY, CHAOS, table)).toBeNull();
    }
    // No table: only chaos converts.
    expect(chaosValueOf(2, DIVINE, null)).toBeNull();
  });
});
