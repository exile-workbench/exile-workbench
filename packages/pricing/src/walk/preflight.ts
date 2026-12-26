// Preflight (R2, R2a, R37, R43): the refusals a ladder or exact run answers before its first search, then rung 0.
// The checks run in the seam's order: rates, the store, a sendable stat in ladder mode, the builder.
import { CurrencyIdSchema, type Result, type Trade2SearchBody } from '@exile-workbench/contracts';
import { noRatesRefusal } from '../ninja/refusal.ts';
import { poe2Policy } from '../policy/poe2.ts';
import type { LadderPolicy, RateId } from '../policy/types.ts';
import { isSent } from '../query/stat-rows.ts';
import type { PricingInput, PricingRefusal, RunContext } from '../types.ts';
import { refuse, refusalKindOf } from './refusal.ts';

/** Rung 0 and its exact text, as `buildQuery` answers it. */
type Rung0 = { readonly body: Trade2SearchBody; readonly text: string };

/** Nothing is spent and nothing is on the tape before the first search. */
const NOTHING_SPENT = (): { spend: { searches: 0; fetches: 0 }; steps: [] } => ({
  spend: { searches: 0, fetches: 0 },
  steps: [],
});

/** R2: an id whose rate is null, zero, negative or not a number is missing (fail closed). */
const missingRates = (rates: RunContext['rates'], required: readonly RateId[]): RateId[] => {
  const ids: RateId[] = [...required];
  if (rates === null) {
    return ids;
  }
  return ids.filter((id) => {
    const rate = rates.rateOf(CurrencyIdSchema.parse(id));
    return rate === null || Number.isNaN(rate) || rate <= 0;
  });
};

export const preflight = (
  input: PricingInput,
  ctx: Pick<RunContext, 'rates' | 'storeWritable' | 'poe1Request'>,
  policy: LadderPolicy = poe2Policy,
): Result<Rung0, PricingRefusal> => {
  const missing = missingRates(ctx.rates, policy.requiredRates);
  if (missing.length > 0) {
    const why = ctx.rates === null ? undefined : 'the run has no positive rate for them';
    const core = {
      kind: refusalKindOf('rate-missing'),
      error: noRatesRefusal(missing, why, policy.game).text,
      retryAfterMs: null,
    };
    return { ok: false, error: refuse(core, NOTHING_SPENT()) };
  }
  if (!ctx.storeWritable) {
    const core = {
      kind: refusalKindOf('store-not-writable'),
      error: `the ${policy.game} archive is unavailable`,
      retryAfterMs: null,
    };
    return { ok: false, error: refuse(core, NOTHING_SPENT()) };
  }
  if (input.mode === 'ladder' && !input.stats.some((stat) => isSent(stat))) {
    const core = {
      kind: refusalKindOf('no-sendable-stat'),
      error: 'no stat the ladder can search',
      retryAfterMs: null,
    };
    return { ok: false, error: refuse(core, NOTHING_SPENT()) };
  }
  // R12: rung 0 searches every active (enabled) stat at its rolled bounds.
  const rung0 = policy.buildQuery(
    input,
    input.stats.filter((stat) => !stat.disabled),
    ctx.poe1Request === undefined ? {} : { poe1Request: ctx.poe1Request },
  );
  if (!rung0.ok) {
    const core = {
      kind: refusalKindOf('not-ported'),
      error: rung0.error.error,
      retryAfterMs: null,
    };
    return { ok: false, error: refuse(core, NOTHING_SPENT()) };
  }
  return rung0;
};
