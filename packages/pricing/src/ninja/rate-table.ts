// rateTableOf (S8 R17): chaos per unit of a currency from a ready view's byTradeId, never 0, negative, NaN or infinite.
import type { NinjaView, RateTable } from './types.ts';

const positiveOrNull = (rate: number | undefined): number | null =>
  rate !== undefined && Number.isFinite(rate) && rate > 0 ? rate : null;

export const rateTableOf = (view: NinjaView): RateTable | null => {
  if (view.kind !== 'ready') {
    return null;
  }
  // A Map, so an inherited name (`constructor`, `__proto__`) is never a rate.
  const rates = new Map<string, number>(Object.entries(view.table.byTradeId));
  return {
    rateOf: (currency) => (currency === 'chaos' ? 1 : positiveOrNull(rates.get(currency))),
    from: view.from,
  };
};
