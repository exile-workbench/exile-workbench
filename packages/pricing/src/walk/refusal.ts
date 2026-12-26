// The refusal mapping: every cause a run ends on and the `PriceRefusalReason` it
// answers, and `refuse`, which carries the spend and the tape of the run into the refusal (every refusal
// carries both).
import type { CallError, PricingRefusal, PricingRefusalKind } from '../types.ts';
import type { RunState } from './state.ts';

/** One row of the mapping table per cause. */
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

/** The mapping, one row a cause. */
const KIND_OF_CAUSE = {
  'no-sendable-stat': 'no-searchable-stat',
  'not-ported': 'not-ported',
  'rate-missing': 'no-rates',
  // The three `ExchangeRefusal` reasons, one to one
  'exchange-no-exchange-prices': 'no-exchange-prices',
  'exchange-store-unavailable': 'store-unavailable',
  'exchange-no-rates': 'no-rates',
  'store-not-writable': 'store-unavailable',
  // A bank or one-sender refusal not waited
  'refusal-not-waited': 'budget',
  'ggg-429': 'rate-limited',
  // `TradeError` class `session`, `Refused{no-session}`
  session: 'session-refused',
  // An aborted call or wait
  aborted: 'stopping',
  'other-trade-error': 'trade-error',
  'refused-stopped': 'stopping',
  // Another `Refused`, a `TransportFailure`, a thrown exception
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
