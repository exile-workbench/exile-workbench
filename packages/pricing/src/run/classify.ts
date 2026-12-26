// R40, R45: one `deps` answer read with S3's types into what the driver does next. The driver owns
// the consequences (the one wait of R44, the fetch-failure count, the refusal), this file only names them.
import type { TradeError } from '@exile-workbench/contracts';
import type {
  Answer,
  CallError,
  PricingDeps,
  Trade2FetchOutcome,
  Trade2SearchResult,
} from '../types.ts';

type Family = 'search' | 'fetch';

/** R45: a 429's retry is never under this, whatever S2's gate answers. */
const RATE_LIMIT_FLOOR_MS = 1000;

export type Outcome =
  | { readonly kind: 'ok'; readonly value: Trade2SearchResult | Trade2FetchOutcome }
  /** R40: a partial fetch: it prices nothing and `onPage` is not told. */
  | { readonly kind: 'failed-fetch'; readonly outcome: Trade2FetchOutcome }
  /** R44, R44a: `partial` is the fetch that stopped on the refusal, null for a whole-call refusal. */
  | {
      readonly kind: 'wait';
      readonly cause: 'budget' | 'one-sender';
      readonly retryAfterMs: number | null;
      readonly partial: Trade2FetchOutcome | null;
    }
  | {
      readonly kind: 'rate-limited';
      readonly retryAfterMs: number;
      readonly partial: Trade2FetchOutcome | null;
    }
  | { readonly kind: 'session-refused'; readonly error: CallError }
  | { readonly kind: 'stopping'; readonly error: CallError }
  | { readonly kind: 'trade-error'; readonly error: TradeError }
  | { readonly kind: 'upstream'; readonly error: CallError };

const isRateLimited = (error: TradeError): boolean =>
  error.status === 429 || error.class === 'rate-limited';

/** The wait, 429, stop or ended login a partial fetch's error asks for, else null (R44a, R45, R40). */
const partialOutcome = (
  outcome: Trade2FetchOutcome,
  family: Family,
  gateMs: PricingDeps['gateMs'],
): Outcome | null => {
  const read = outcome.error === null ? null : readError(outcome.error, family, gateMs);
  if (read?.kind === 'wait' || read?.kind === 'rate-limited') {
    return { ...read, partial: outcome };
  }
  return read?.kind === 'stopping' || read?.kind === 'session-refused' ? read : null;
};

function readError(error: CallError, family: Family, gateMs: PricingDeps['gateMs']): Outcome {
  switch (error.kind) {
    case 'trade-error': {
      if (isRateLimited(error)) {
        const retryAfterMs = Math.max(RATE_LIMIT_FLOOR_MS, gateMs(family));
        return { kind: 'rate-limited', retryAfterMs, partial: null };
      }
      return error.class === 'session'
        ? { kind: 'session-refused', error }
        : { kind: 'trade-error', error };
    }
    case 'refused': {
      if (error.reason === 'budget') {
        return { kind: 'wait', cause: 'budget', retryAfterMs: error.retryAfterMs, partial: null };
      }
      if (error.reason === 'stopped') {
        return { kind: 'stopping', error };
      }
      return error.reason === 'no-session'
        ? { kind: 'session-refused', error }
        : { kind: 'upstream', error };
    }
    case 'transport': {
      if (error.cause === 'one-sender') {
        return {
          kind: 'wait',
          cause: 'one-sender',
          retryAfterMs: error.retryAfterMs,
          partial: null,
        };
      }
      return error.cause === 'aborted' ? { kind: 'stopping', error } : { kind: 'upstream', error };
    }
  }
}

/** Reads one answer of `family`; `gateMs` is S2's gate after a GGG 429 (R45). */
export const classify = (
  answer: Answer,
  family: Family,
  gateMs: PricingDeps['gateMs'],
): Outcome => {
  if (!answer.ok) {
    return readError(answer.error, family, gateMs);
  }
  const value = answer.value;
  if (!('complete' in value) || value.complete) {
    return { kind: 'ok', value };
  }
  return partialOutcome(value, family, gateMs) ?? { kind: 'failed-fetch', outcome: value };
};
