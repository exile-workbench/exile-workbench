// S21 R11: the provisional price of one fetched page, by S4's own rule: the page's summary, the band's low as the
// headline iff the status is ok (`walk/finish.ts` headlineOf), shown by showPrice with `info` null. Pure.
import {
  ChaosSchema,
  CurrencyIdSchema,
  type ProvisionalShown,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { summarise } from '../band/summarise.ts';
import type { RateTable } from '../ninja/types.ts';
import { showPrice } from './show-price.ts';

export type ProvisionalContext = {
  readonly nowMs: number;
  readonly rates: RateTable;
  readonly ownAccounts: readonly string[];
  readonly unitAsked: 'exalted' | 'chaos';
};

/** The page's provisional shown block, or null when it prices no band or its table lacks divine or exalted. */
export const provisionalOf = (
  page: readonly Trade2Listing[],
  ctx: ProvisionalContext,
): ProvisionalShown | null => {
  const divine = ctx.rates.rateOf(CurrencyIdSchema.parse('divine'));
  const exalted = ctx.rates.rateOf(CurrencyIdSchema.parse('exalted'));
  const summary = summarise(page, ctx);
  const { band } = summary;
  if (summary.status !== 'ok' || band === null || divine === null || exalted === null) {
    return null;
  }
  const low = ChaosSchema.parse(band.low);
  const range = { low, high: ChaosSchema.parse(band.high) };
  const rates = { divine: ChaosSchema.parse(divine), exalted: ChaosSchema.parse(exalted) };
  const marketAsks = summary.marketAsks === null ? null : ChaosSchema.parse(summary.marketAsks);
  const shown = showPrice(
    {
      price: { amount: low, currency: 'chaos' },
      band: range,
      info: null,
      rates,
      marketAsks,
      comparables: summary.comparables,
      outliersRemoved: summary.outliersRemoved,
      droppedMine: summary.droppedMine,
    },
    ctx.unitAsked,
  );
  return {
    ...shown,
    info: null,
    chaos: { price: low, band: range, rates, ...(marketAsks === null ? {} : { marketAsks }) },
  };
};
