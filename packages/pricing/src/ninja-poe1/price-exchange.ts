// priceExchangePoe1 (S23 R28, X25): an exchange-mode PoE1 input priced at 0 searches off the stored pass, never from
// the trade ladder (`oldr: can-suggest.ts:73-83`). The answer is S8's ExchangePart: price per unit, the stack's total
// beside it (D-S23X-7).
import {
  CurrencyIdSchema,
  type CurrencyId,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';
import type { ExchangePart, ExchangeRefusal, RateTable } from '../ninja/types.ts';
import { poe1PassAge } from './pass-age.ts';
import type { DenseSplit } from './split.ts';

type ExchangeRecord = {
  readonly refName: string;
  readonly tradeTag: CurrencyId | null;
  readonly stackSize: number | null;
};

/** The stored pass the price reads: its split, rates and download time; null when the league has none. */
export type Poe1Pass = {
  readonly split: DenseSplit;
  readonly rates: RateTable | null;
  readonly downloadedMs: number;
};

const NO_SPEND = { searches: 0, fetches: 0 } as const;

/** APT's namespaces in its map's order (`Prices.ts:165-202`): an exchange record names no namespace of its own. */
const NAMESPACES = ['ITEM', 'DIVINATION_CARD', 'CAPTURED_BEAST', 'UNIQUE', 'GEM'] as const;

/** The first line named `refName` with no variant, by namespace order. */
const lineOf = (split: DenseSplit, refName: string) =>
  NAMESPACES.flatMap((ns) => split.lines.get(ns) ?? []).find(
    (line) => line.name === refName && line.variant === undefined,
  ) ?? null;

export const priceExchangePoe1 = (
  record: ExchangeRecord,
  pass: Poe1Pass | null,
  ctx: { readonly nowMs: number; readonly league: LeagueId },
): Result<ExchangePart, ExchangeRefusal> => {
  const age = poe1PassAge(pass?.downloadedMs ?? null, ctx);
  if (pass === null || age.kind === 'none') {
    // D-S23X-8: S8's no-market part carries rates S1 requires above 0; with no pass there are none, so the market
    // gap is S1's `no-exchange-prices` refusal with R29's text.
    const text = age.kind === 'none' ? age.exchange : '';
    return {
      ok: false,
      error: { reason: 'no-exchange-prices', types: [], downloading: false, text },
    };
  }
  const divine = pass.rates?.rateOf(CurrencyIdSchema.parse('divine')) ?? null;
  if (pass.rates === null || divine === null) {
    return {
      ok: false,
      error: { reason: 'no-rates', missing: ['divine'], text: 'no fresh poe1 rates (divine)' },
    };
  }
  const exalted = pass.rates.rateOf(CurrencyIdSchema.parse('exalted'));
  const common = {
    // No exalted rate is invented; PoE1 prices read none.
    rates: exalted === null || exalted <= 0 ? { divine } : { divine, exalted },
    ratesFrom: pass.rates.from,
    spend: NO_SPEND,
    comparables: 0 as const,
  };
  const line = lineOf(pass.split, record.refName);
  if (line === null) {
    return {
      ok: true,
      value: {
        status: 'no-market',
        price: null,
        divine: null,
        basis: null,
        warnings: [`poe.ninja lists no ${record.refName}`, ...age.warnings],
        ...common,
      },
    };
  }
  const size = record.stackSize ?? 1;
  return {
    ok: true,
    value: {
      status: 'ok',
      price: { amount: line.chaos, currency: 'chaos' },
      divine: line.chaos / divine,
      basis: 'exchange',
      warnings: [...age.warnings],
      ...(size > 1 ? { stack: { size, total: line.chaos * size } } : {}),
      ...common,
    },
  };
};
