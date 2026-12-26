// priceExchange (S8 R20, R25, R26, S17 R13): the 0-search price of an exchange record off the view's exchange line.
import type { CurrencyId, Result } from '@exile-workbench/contracts';
import { lookupExchangeLine } from './lookup.ts';
import { noRatesRefusal } from './refusal.ts';
import type { ExchangePart, ExchangeRefusal, NinjaView } from './types.ts';
import { exchangeWarnings, isStack } from './warnings.ts';

/** S4's exchange record (S8 inputs, X25). */
type ExchangeRecord = {
  readonly refName: string;
  readonly tradeTag: CurrencyId | null;
  readonly stackSize: number | null;
};

const NO_SPEND = { searches: 0, fetches: 0 } as const;

export const priceExchange = (
  record: ExchangeRecord,
  view: NinjaView,
): Result<ExchangePart, ExchangeRefusal> => {
  const found = lookupExchangeLine(record, view);
  if (!found.ok) {
    return found;
  }
  // Not reached: the lookup refuses every missing view. Kept so the rates below read a ready table.
  if (view.kind === 'missing') {
    return { ok: false, error: noRatesRefusal(['divine', 'exalted']) };
  }
  const { divineChaos, exaltedChaos } = view.table;
  const common = {
    rates: { divine: divineChaos, exalted: exaltedChaos },
    ratesFrom: view.from,
  };
  const { hit } = found.value;
  if (hit === null) {
    return {
      ok: true,
      value: {
        status: 'no-market',
        price: null,
        divine: null,
        ...common,
        basis: null,
        warnings: [found.value.warning],
        spend: NO_SPEND,
        comparables: 0,
      },
    };
  }
  const { chaos, thin, spike } = hit;
  const divine = chaos / divineChaos;
  const { refName, stackSize } = record;
  return {
    ok: true,
    value: {
      status: 'ok',
      price: { amount: chaos, currency: 'chaos' },
      divine,
      ...common,
      basis: 'exchange',
      warnings: exchangeWarnings({
        refName,
        divine,
        thin,
        stackSize,
        ...(spike === undefined ? {} : { spike }),
        ...(view.table.core === undefined ? {} : { core: view.table.core }),
      }),
      ...(thin ? { thin: true as const } : {}),
      ...(isStack(stackSize) ? { stack: { size: stackSize, total: chaos * stackSize } } : {}),
      spend: NO_SPEND,
      comparables: 0,
    },
  };
};
