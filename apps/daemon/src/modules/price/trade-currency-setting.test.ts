// @layer unit. S19 R12 (branch W): the price module's settings schema takes an accented trade currency, the rest of its default kept.
import { describe, expect, it } from 'vitest';
import { priceModule } from './index.ts';

// A \u escape, so no editor normalisation can change it.
const ACCENTED = 'm\u00f3rrigans-insight';

describe('price trade currency', () => {
  it('the price settings accept trade.currency m\u00f3rrigans-insight', () => {
    const parsed = priceModule.settings.safeParse({
      trade: { collapse: 'app', currency: ACCENTED, listed: null },
    });

    expect(parsed.error).toBeUndefined();
    expect(parsed.data).toEqual({ trade: { collapse: 'app', currency: ACCENTED, listed: null } });
  });
});
