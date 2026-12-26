// S4 R0, R42: an exchange-line item is priced by S8's `priceExchange` before any ladder step, at 0 searches and 0
// fetches. Its `ExchangePart` is copied into the PriceRun, its `ExchangeRefusal` refused by the refusal table.
import {
  ChaosSchema,
  DivineSchema,
  PRICE_RUN_VERSION,
  type PriceRun,
  type Result,
} from '@exile-workbench/contracts';
import type { ExchangePart, ExchangeRefusal } from '../ninja/types.ts';
import type { PricingDeps, PricingInput, PricingRefusal, RunContext } from '../types.ts';
import { refusalKindOf, type RefusalCause } from '../walk/refusal.ts';

/** R42's refusal table: S8's three reasons, one row each, onto the spec's mapping rows. */
const CAUSE_OF_REASON = {
  'no-rates': 'exchange-no-rates',
  'no-exchange-prices': 'exchange-no-exchange-prices',
  'store-unavailable': 'exchange-store-unavailable',
} as const satisfies Record<ExchangeRefusal['reason'], RefusalCause>;

type ExchangeInput = Pick<PricingInput, 'game' | 'league' | 'filters' | 'exchange'>;

const refusalOf = (refusal: ExchangeRefusal): PricingRefusal => ({
  kind: refusalKindOf(CAUSE_OF_REASON[refusal.reason]),
  error: refusal.text,
  retryAfterMs: null,
  spend: { searches: 0, fetches: 0 },
  steps: [],
});

/** R42: the page, the replay identity and the tape of a run that searched nothing. */
const unsearched = () =>
  ({
    band: null,
    info: null,
    floor: null,
    marketAsks: null,
    mode: null,
    medianChaos: null,
    medianAgeDays: null,
    priceFixing: false,
    outliersRemoved: 0,
    comparables: 0,
    freshCount: 0,
    stale: false,
    totalMatching: 0,
    droppedMine: 0,
    strictAnchor: null,
    countOracle: { skipped: 'exchange' },
    queryBody: null,
    modVector: [],
    droppedMods: [],
    loweredMins: false,
    soften: null,
    relaxedIdentity: [],
    unimposedMods: [],
    populationSwap: null,
    steps: [],
    rungs: [],
    dropOrderPreview: [],
    spend: { searches: 0, fetches: 0 },
    queryId: null,
    rung: null,
    listings: [],
    outliers: [],
  }) as const;

const runOf = (
  part: ExchangePart,
  parts: { readonly input: ExchangeInput; readonly runId: string },
): PriceRun => {
  const { input, runId } = parts;
  return {
    v: PRICE_RUN_VERSION,
    runId,
    game: input.game,
    league: input.league,
    form: 'itemText',
    status: part.status,
    price:
      part.price === null
        ? null
        : { amount: ChaosSchema.parse(part.price.amount), currency: 'chaos' },
    divine: part.divine === null ? null : DivineSchema.parse(part.divine),
    basis: part.basis,
    ...unsearched(),
    identified: !input.filters.unidentified.value,
    rates: {
      divine: ChaosSchema.parse(part.rates.divine),
      ...(part.rates.exalted === undefined
        ? {}
        : { exalted: ChaosSchema.parse(part.rates.exalted) }),
    },
    ratesFrom: part.ratesFrom,
    warnings: [...part.warnings],
    ...(part.stack === undefined
      ? {}
      : { stack: { size: part.stack.size, total: ChaosSchema.parse(part.stack.total) } }),
    ...(part.thin === undefined ? {} : { thin: part.thin }),
  };
};

/** The driver's `mode: 'exchange'` route: one pure S8 step, no command, `ctx.rng` drawn once for the run id. */
export const priceExchangeRun = (
  input: ExchangeInput,
  ctx: Pick<RunContext, 'ninja' | 'rng'>,
  deps: Pick<PricingDeps, 'priceExchange'>,
): Result<PriceRun, PricingRefusal> => {
  if (input.exchange === null) {
    throw new Error('priceExchangeRun: an exchange-mode input carries no exchange record');
  }
  const answered = deps.priceExchange(input.exchange, ctx.ninja);
  if (!answered.ok) {
    return { ok: false, error: refusalOf(answered.error) };
  }
  return { ok: true, value: runOf(answered.value, { input, runId: ctx.rng() }) };
};
