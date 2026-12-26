// poe1RatesOf (S23 R27): the PoE1 rates off the stored pass, as APT reads them (`apt: Prices.ts:60-63`): divine is
// `ITEM` `Divine Orb` with no variant, taken only at 30 chaos or more; chaos is 1.
import { CurrencyIdSchema, type RatesFrom } from '@exile-workbench/contracts';
import type { RateTable } from '../ninja/types.ts';
import { findLine, type DenseSplit } from './split.ts';

/** `if (divine && divine.chaos >= 30)`: a lower value is a broken line, never a rate. */
const DIVINE_MIN_CHAOS = 30;

/** The pass's rate table, null without a divine rate (every PoE1 ladder input then refuses `no-rates`). */
export const poe1RatesOf = (split: DenseSplit, from: RatesFrom): RateTable | null => {
  const divine = findLine(split, { ns: 'ITEM', name: 'Divine Orb', variant: null })?.chaos ?? null;
  if (divine === null || Number.isNaN(divine) || divine < DIVINE_MIN_CHAOS) {
    return null;
  }
  const rates = new Map([
    [CurrencyIdSchema.parse('divine'), divine],
    [CurrencyIdSchema.parse('chaos'), 1],
  ]);
  return { rateOf: (currency) => rates.get(currency) ?? null, from };
};
