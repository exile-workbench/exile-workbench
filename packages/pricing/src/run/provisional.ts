// The provisional price of one fetched page, by the run's own rule: the page's summary, PoE2's
// headline iff the status is ok (`walk/finish.ts` headlineOf), shown by showPrice with `info` null. Pure.
import {
  ChaosSchema,
  CurrencyIdSchema,
  type ProvisionalShown,
  type Trade2Listing,
} from '@exile-workbench/contracts';
import { headlineAsk } from '../band/headline.ts';
import { summarise } from '../band/summarise.ts';
import type { RateTable } from '../ninja/types.ts';
import { poe2Policy } from '../policy/poe2.ts';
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
  const ask = headlineAsk(summary, poe2Policy.headline);
  if (
    summary.status !== 'ok' ||
    band === null ||
    ask === null ||
    divine === null ||
    exalted === null
  ) {
    return null;
  }
  const price = ChaosSchema.parse(ask);
  const range = { low: ChaosSchema.parse(band.low), high: ChaosSchema.parse(band.high) };
  const rates = { divine: ChaosSchema.parse(divine), exalted: ChaosSchema.parse(exalted) };
  const marketAsks = summary.marketAsks === null ? null : ChaosSchema.parse(summary.marketAsks);
  const shown = showPrice(
    {
      price: { amount: price, currency: 'chaos' },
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
    chaos: { price, band: range, rates, ...(marketAsks === null ? {} : { marketAsks }) },
  };
};
