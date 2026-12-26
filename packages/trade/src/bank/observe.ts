// Observe one answer (R20): resync the family's windows, gate on a 429 (R12) or a restriction (R13), count strikes, record incidents, log.
import type { Family } from '@exile-workbench/contracts';
import { capacityFor, type ForeignBurn } from './capacity.ts';
import { FOREIGN_BURST_WINDOW_MS, FOREIGN_WINDOW_MS, TOO_MANY_REQUESTS } from './constants.ts';
import type { FamilyLimiter } from './family-limiter.ts';
import { decideRestriction, decideTooMany, windowBounds, type GateDecision } from './gate.ts';
import { parseRateHeaders } from './headers.ts';
import type { IncidentRing } from './incidents.ts';
import {
  foreignSpendLine,
  gateClampLine,
  resyncLine,
  restrictionLine,
  tooManyRequestsLine,
} from './log.ts';
import type { ResyncResult } from './resync.ts';
import type { BankLog, ObserveInput, ObserveResult, TransportIdentityId } from './types.ts';

export type ObserveState = {
  /** The family's limiter, `null` for `history` with no account or a family no one declared, S48 R23 (nothing is learned). */
  readonly limiterFor: (identity: TransportIdentityId, family: Family) => FamilyLimiter | null;
  readonly incidentsFor: (identity: TransportIdentityId) => IncidentRing;
  readonly log: BankLog;
};

/** Monotonic `nowMs`, and the incident's `origin` and `traceId` (not in `ObserveInput`, X16). */
export type ObserveContext = {
  readonly nowMs: number;
  readonly origin: string;
  readonly traceId: string;
};

/** A gate R12 or R13 just set: the pump (Task 18) evicts with `appliedMs` as retryAfter (R14). */
export type GateSet = {
  readonly identity: TransportIdentityId;
  readonly family: Family;
  readonly appliedMs: number;
  readonly gateUntilMs: number;
};

/** `windowsChanged` = the resync destroyed, created or pushed: the R22 burn save point. */
export type ObserveOutcome = ObserveResult & {
  readonly gated: GateSet | null;
  readonly windowsChanged: boolean;
};

const NOT_OBSERVED: ObserveOutcome = {
  observed: false,
  burned: 0,
  gated: null,
  windowsChanged: false,
} as const;

const NO_RESYNC: ResyncResult = {
  windows: [],
  destroyed: 0,
  created: 0,
  burned: 0,
  requests: 0,
} as const;

type ForeignTerms = { readonly perHour: number; readonly reserve: number; readonly burst: number };

// The foreign spend line's terms (`Limiter.cs` ForeignPerHour, ForeignReserve, ForeignBurst): the reserve
// is the longest window's sustained reserve for a click, 0 when one window is both shortest and longest.
const foreignTerms = (limiter: FamilyLimiter, nowMs: number): ForeignTerms => {
  const burns: readonly ForeignBurn[] = limiter.foreignBurns;
  const perHour = burns
    .filter((b) => b.at > nowMs - FOREIGN_WINDOW_MS)
    .reduce((sum, b) => sum + b.requests, 0);
  const burst = Math.max(
    0,
    ...burns.filter((b) => b.at > nowMs - FOREIGN_BURST_WINDOW_MS).map((b) => b.requests),
  );
  const { shortest, longest } = windowBounds(limiter.windows);
  const caps = capacityFor(limiter.windows, { priority: 'click', foreignBurns: burns, nowMs });
  const window = limiter.windows[longest];
  const reserve =
    window === undefined || longest === shortest ? 0 : window.max - (caps[longest] ?? window.max);
  return { perHour, reserve, burst };
};

const logLearned = (
  state: ObserveState,
  input: ObserveInput,
  learned: {
    readonly result: ResyncResult;
    readonly limiter: FamilyLimiter;
    readonly nowMs: number;
  },
): void => {
  const { result } = learned;
  const subject = { identity: input.identity, family: input.family };
  if (result.destroyed > 0 || result.created > 0 || result.burned > 0) {
    state.log.info(resyncLine({ ...subject, ...result }));
  }
  if (result.requests > 0) {
    const terms = foreignTerms(learned.limiter, learned.nowMs);
    state.log.info(foreignSpendLine({ ...subject, requests: result.requests, ...terms }));
  }
};

// Extends the gate (never shortens) and logs the clamp when the asked gate passed the ceiling (R32).
const setGate = (
  state: ObserveState,
  input: ObserveInput,
  gate: {
    readonly limiter: FamilyLimiter;
    readonly decision: GateDecision;
    readonly nowMs: number;
  },
): GateSet => {
  const { limiter, decision } = gate;
  limiter.extendGate(gate.nowMs + decision.appliedMs);
  if (decision.askedMs > decision.appliedMs) {
    state.log.warn(gateClampLine({ identity: input.identity, family: input.family, ...decision }));
  }
  return {
    identity: input.identity,
    family: input.family,
    appliedMs: decision.appliedMs,
    gateUntilMs: limiter.gateUntil,
  };
};

const gateSec = (gated: GateSet): number => Math.trunc(gated.appliedMs / 1000);

// The 429 line and incident: the gate applied, the strikes after this one, the caller's origin (R12, R32).
const recordTooMany = (
  state: ObserveState,
  input: ObserveInput,
  hit: {
    readonly gated: GateSet;
    readonly ctx: ObserveContext;
    readonly retryAfterMs: number;
    readonly strikes: number;
  },
): void => {
  const { gated, ctx, strikes } = hit;
  state.log.warn(
    tooManyRequestsLine({
      identity: input.identity,
      family: input.family,
      spender: input.spender,
      gateMs: gated.appliedMs,
      retryAfterMs: hit.retryAfterMs,
      strikes,
    }),
  );
  state.incidentsFor(input.identity).record({
    atMs: ctx.nowMs,
    kind: '429',
    family: input.family,
    origin: ctx.origin,
    gateSec: gateSec(gated),
    strikes,
    traceId: ctx.traceId,
  });
};

// The restriction line and incident: no strike and an empty origin, the restriction is not ours (R13).
const recordRestriction = (
  state: ObserveState,
  input: ObserveInput,
  hit: { readonly gated: GateSet; readonly ctx: ObserveContext; readonly restrictionMs: number },
): void => {
  const { gated, ctx } = hit;
  state.log.warn(
    restrictionLine({
      identity: input.identity,
      family: input.family,
      gateMs: gated.appliedMs,
      restrictionMs: hit.restrictionMs,
    }),
  );
  state.incidentsFor(input.identity).record({
    atMs: ctx.nowMs,
    kind: 'restricted',
    family: input.family,
    origin: '',
    gateSec: gateSec(gated),
    strikes: 0,
    traceId: ctx.traceId,
  });
};

/**
 * R20: `status: null` learns nothing and changes nothing. Any other answer resyncs (R5). A 429 gates per
 * R12 and adds a strike, an incident and 1 to `tooManyRequests`. Any other status resets the strikes and
 * gates only on a restriction (R13), so a trade error answer never gates unless it is a 429 (R27).
 */
export const observe = (
  state: ObserveState,
  input: ObserveInput,
  ctx: ObserveContext,
): ObserveOutcome => {
  const limiter = input.status === null ? null : state.limiterFor(input.identity, input.family);
  if (input.status === null || limiter === null) {
    return NOT_OBSERVED;
  }
  const { nowMs } = ctx;
  const parsed = parseRateHeaders(input.headers, input.status);
  const result = parsed === null ? NO_RESYNC : limiter.learn(parsed, nowMs);
  logLearned(state, input, { result, limiter, nowMs });
  const learned = {
    // An answer that says nothing about pacing is not an observation (R3, AC35), though it still resets strikes (R13).
    observed: parsed !== null,
    burned: result.requests,
    windowsChanged: result.destroyed > 0 || result.created > 0 || result.burned > 0,
  };
  if (input.status === TOO_MANY_REQUESTS) {
    const retryAfterMs = parsed?.retryAfterMs ?? 0;
    const decision = decideTooMany(limiter.windows, {
      retryAfterMs,
      strikes: limiter.strikes,
      gateUntilMs: limiter.gateUntil,
      nowMs,
    });
    limiter.strikes += 1;
    limiter.tooManyRequests += 1;
    const gated = setGate(state, input, { limiter, decision, nowMs });
    recordTooMany(state, input, { gated, ctx, retryAfterMs, strikes: limiter.strikes });
    return { ...learned, gated };
  }
  limiter.strikes = 0;
  const restrictionMs = parsed?.restrictionMs ?? 0;
  if (restrictionMs <= 0) {
    return { ...learned, gated: null };
  }
  const decision = decideRestriction(restrictionMs);
  const gated = setGate(state, input, { limiter, decision, nowMs });
  recordRestriction(state, input, { gated, ctx, restrictionMs });
  return { ...learned, gated };
};
