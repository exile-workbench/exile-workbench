// The gate a 429 (R12) or a restriction (R13) asks for: the tier term, the bare-429 fallback and the clamp to the ceiling.
import { GATE_CEILING_MS, GATE_FALLBACK_MIN_MS } from './constants.ts';
import type { WindowSpec } from './window.ts';

/** What a gate decision reads of a window: its spec and its live count (held slots included). */
export type GateWindow = WindowSpec & { readonly live: (nowMs: number) => number };

/** `askedMs` before the clamp, `appliedMs` after it: a clamp line is due when they differ (R32). */
export type GateDecision = { readonly askedMs: number; readonly appliedMs: number };

export type TooManyInput = {
  readonly retryAfterMs: number;
  /** The family's strikes before this 429. */
  readonly strikes: number;
  /** The family's gate end before this 429, monotonic ms. */
  readonly gateUntilMs: number;
  readonly nowMs: number;
};

export type WindowBounds = { readonly shortest: number; readonly longest: number };

/** Shortest and longest by period, ties to the first window in window order (R10, R12). -1 when there is none. */
export const windowBounds = (windows: readonly WindowSpec[]): WindowBounds => {
  let shortest = -1;
  let longest = -1;
  windows.forEach((w, i) => {
    if (shortest < 0 || w.periodMs < (windows[shortest]?.periodMs ?? 0)) {
      shortest = i;
    }
    if (longest < 0 || w.periodMs > (windows[longest]?.periodMs ?? 0)) {
      longest = i;
    }
  });
  return { shortest, longest };
};

/** The clamp to the longest window GGG published (R12, R13, I3). */
const clampGate = (askedMs: number): GateDecision => ({
  askedMs,
  appliedMs: Math.min(askedMs, GATE_CEILING_MS),
});

/** The tier term: the longest timeout among windows at capacity (live count at or above max), 0 when none is. */
const tierTermMs = (windows: readonly GateWindow[], nowMs: number): number =>
  Math.max(0, ...windows.filter((w) => w.live(nowMs) >= w.max).map((w) => w.timeoutMs));

// Both terms 0: the shortest window's timeout, or the longest timeout when the previous 429's gate has
// ended with strikes standing (a request granted after that gate), each at least 60000 ms (R12, model ADV C).
const fallbackMs = (windows: readonly GateWindow[], input: TooManyInput): number => {
  const repeat = input.strikes >= 1 && input.nowMs >= input.gateUntilMs;
  const timeoutMs = repeat
    ? Math.max(0, ...windows.map((w) => w.timeoutMs))
    : (windows[windowBounds(windows).shortest]?.timeoutMs ?? 0);
  return Math.max(timeoutMs, GATE_FALLBACK_MIN_MS);
};

/** R12: `max(Retry-After, tier term)` read after the resync, the fallback when both are 0, clamped. */
export const decideTooMany = (
  windows: readonly GateWindow[],
  input: TooManyInput,
): GateDecision => {
  const asked = Math.max(input.retryAfterMs, tierTermMs(windows, input.nowMs));
  return clampGate(asked > 0 ? asked : fallbackMs(windows, input));
};

/** R13: a restriction above 0 gates for itself, clamped. */
export const decideRestriction = (restrictionMs: number): GateDecision => clampGate(restrictionMs);
