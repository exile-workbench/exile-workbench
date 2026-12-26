// The refusal mapping (spec "Refusal mapping"): every cause a run ends on and the S1 `PriceRefusalReason` it
// answers, and `refuse`, which carries the spend and the tape of the run into the refusal (R37: every refusal
// carries both).
import type { CallError, PricingRefusal, PricingRefusalKind } from '../types.ts';
import type { RunState } from './state.ts';

/** One row of the spec's mapping table per cause. */
export type RefusalCause =
  | 'no-sendable-stat'
  | 'not-ported'
  | 'rate-missing'
  | 'exchange-no-exchange-prices'
  | 'exchange-store-unavailable'
  | 'exchange-no-rates'
  | 'store-not-writable'
  | 'refusal-not-waited'
  | 'ggg-429'
  | 'session'
  | 'aborted'
  | 'other-trade-error'
  | 'refused-stopped'
  | 'other-upstream';

/** The spec's table, row by row, in its order. */
const KIND_OF_CAUSE = {
  // R37
  'no-sendable-stat': 'no-searchable-stat',
  // R43
  'not-ported': 'not-ported',
  // R2
  'rate-missing': 'no-rates',
  // R42: S8's three `ExchangeRefusal` reasons, one to one
  'exchange-no-exchange-prices': 'no-exchange-prices',
  'exchange-store-unavailable': 'store-unavailable',
  'exchange-no-rates': 'no-rates',
  // R2a
  'store-not-writable': 'store-unavailable',
  // R44, R44a: a bank or one-sender refusal not waited
  'refusal-not-waited': 'budget',
  // R45
  'ggg-429': 'rate-limited',
  // R40: `TradeError` class `session`, `Refused{no-session}`
  session: 'session-refused',
  // R46: an aborted call or wait
  aborted: 'stopping',
  // R40
  'other-trade-error': 'trade-error',
  // R40
  'refused-stopped': 'stopping',
  // R40, R43: another `Refused`, a `TransportFailure`, a thrown exception
  'other-upstream': 'upstream',
} as const satisfies Record<RefusalCause, PricingRefusalKind>;

export const refusalKindOf = (cause: RefusalCause): PricingRefusalKind => KIND_OF_CAUSE[cause];

/** A refusal's `error` text for the call error it ends on; null is a fetch that came back incomplete. */
export const errorTextOf = (error: CallError | null): string => {
  if (error === null) {
    return 'a fetch came back incomplete';
  }
  switch (error.kind) {
    case 'trade-error': {
      return `trade2 answered ${String(error.status)}: ${error.message}`;
    }
    case 'refused': {
      return `the call was refused (${error.reason}): ${error.detail}`;
    }
    case 'transport': {
      return `the call failed (${error.cause}): ${error.detail}`;
    }
  }
};

type RefusalCore = Pick<PricingRefusal, 'kind' | 'error' | 'retryAfterMs'>;

/** A refusal with a copy of the run's spend and tape as they stand. */
export const refuse = (
  core: RefusalCore,
  state: Pick<RunState, 'spend' | 'steps'>,
): PricingRefusal => ({
  kind: core.kind,
  error: core.error,
  retryAfterMs: core.retryAfterMs,
  spend: { searches: state.spend.searches, fetches: state.spend.fetches },
  steps: state.steps.map((step) => ({ ...step })),
});
