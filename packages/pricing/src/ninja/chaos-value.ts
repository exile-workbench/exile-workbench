// chaosValueOf (S8 R18): the one owner of conversion. Chaos answers before any lookup, an unpriced ask is null, never a throw.
import type { CurrencyId } from '@exile-workbench/contracts';
import type { RateTable } from './types.ts';

export const chaosValueOf = (
  amount: number,
  currency: CurrencyId,
  table: RateTable | null,
): number | null => {
  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  if (currency === 'chaos') {
    return amount;
  }
  const rate = table?.rateOf(currency) ?? null;
  return rate === null ? null : amount * rate;
};
