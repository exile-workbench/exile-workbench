// Admission (R15, R16, R17): a request is admitted with its deadline or refused before it joins the queue.
import type { GrantCeiling } from './background-ceiling.ts';
import type { ForeignBurn } from './capacity.ts';
import { BACKGROUND_REFUSAL_MS, WAIT_BOUND_MS } from './constants.ts';
import { estimateWait } from './estimate.ts';
import { refuse, type Refusal } from './refusal.ts';
import type { BankRequest } from './types.ts';
import type { LimitWindow } from './window.ts';

/** What admission reads of one identity's family. The pump passes `aheadCount = queue.ahead(job).length`. */
export type AdmissionState = {
  readonly windows: readonly LimitWindow[];
  readonly foreignBurns: readonly ForeignBurn[];
  /** Monotonic instant the family's gate ends, at or before now when not gated. */
  readonly gateUntilMs: number;
  /** Queued jobs of the family with an equal or higher rank, served before this one (R17). */
  readonly aheadCount: number;
  readonly ceiling: GrantCeiling;
};

/** `deadline` is admittedAt + 30000 for click and agent, null for background (R17). */
export type Admitted = { readonly kind: 'admitted'; readonly deadline: number | null };

/** The wait for this job: the queue ahead plus itself, from the gate left (R17, R18); S21 R12's onAdmitted reads it. */
export const projectedWait = (req: BankRequest, state: AdmissionState, nowMs: number): number =>
  estimateWait(state.windows, {
    priority: req.priority,
    foreignBurns: state.foreignBurns,
    count: state.aheadCount + 1,
    gateLeftMs: Math.max(0, state.gateUntilMs - nowMs),
    nowMs,
  });

// Gated first, then the search ceiling, then the wait (R15, R16; Q9 dropped the empty-window clause).
const admitBackground = (
  req: BankRequest,
  state: AdmissionState,
  nowMs: number,
): Admitted | Refusal => {
  const gateLeftMs = state.gateUntilMs - nowMs;
  if (gateLeftMs > 0) {
    return refuse('gated', gateLeftMs);
  }
  if (req.family === 'search' && !state.ceiling.canGrant(nowMs)) {
    return refuse('background-ceiling', state.ceiling.retryAfterMs(nowMs));
  }
  const waitMs = projectedWait(req, state, nowMs);
  return waitMs < BACKGROUND_REFUSAL_MS
    ? { kind: 'admitted', deadline: null }
    : refuse('background-wait', waitMs);
};

// Click and agent skip the ceiling and are refused only past the wait bound (R16, R17).
const admitInteractive = (
  req: BankRequest,
  state: AdmissionState,
  nowMs: number,
): Admitted | Refusal => {
  const waitMs = projectedWait(req, state, nowMs);
  return waitMs > WAIT_BOUND_MS
    ? refuse('wait-bound', waitMs)
    : { kind: 'admitted', deadline: nowMs + WAIT_BOUND_MS };
};

export const admit = (
  req: BankRequest,
  state: AdmissionState,
  nowMs: number,
): Admitted | Refusal => {
  switch (req.priority) {
    case 'background':
      return admitBackground(req, state, nowMs);
    case 'click':
    case 'agent':
      return admitInteractive(req, state, nowMs);
  }
};
