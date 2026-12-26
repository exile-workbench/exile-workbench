// A refusal (R19): a reason with an integer retryAfterMs >= 0, and its client text "Retry after N seconds".
import type { RefusalReason } from './types.ts';

export type Refusal = {
  readonly kind: 'refused';
  readonly reason: RefusalReason;
  readonly retryAfterMs: number;
};

/** A refusal whose retryAfterMs is rounded up to an integer and floored at 0 (R19). */
export const refuse = (reason: RefusalReason, retryAfterMs: number): Refusal => ({
  kind: 'refused',
  reason,
  retryAfterMs: Math.max(0, Math.ceil(retryAfterMs)),
});

/** N rounds half away from zero, like both references (`Coordinator.cs:49-61`). */
export const refusalText = (retryAfterMs: number): string => {
  const seconds = retryAfterMs / 1000;
  const n = Math.sign(seconds) * Math.round(Math.abs(seconds));
  return `Retry after ${String(Math.abs(n) === 0 ? 0 : n)} seconds`;
};
