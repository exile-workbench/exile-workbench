// Window capacity per priority, a port of `Limiter.EffectiveMax` (`Limiter.cs:330-432`) with the burst floor of ADR-0004 as amended.
import type { Priority } from '@exile-workbench/contracts';
import {
  AGENT_RESERVE_LONG_FRACTION,
  FOREIGN_BURST_WINDOW_MS,
  FOREIGN_RESERVE_CAP_FRACTION,
  FOREIGN_WINDOW_MS,
  RESERVE_BURST_SLOTS,
  RESERVE_LONG_FRACTION,
  SUSTAINED_HEADROOM,
} from './constants.ts';
import type { WindowSpec } from './window.ts';

/** Server-counted spend we never granted, in requests, at the monotonic instant we learned of it. */
export type ForeignBurn = { readonly at: number; readonly requests: number };

export type CapacityInput = {
  readonly priority: Priority;
  readonly foreignBurns: readonly ForeignBurn[];
  readonly nowMs: number;
};

type ForeignTerms = { readonly perHour: number; readonly burst: number };

// perHour sums the burns of the last hour, burst is the largest single burn of the last 10 minutes.
const foreignTerms = (burns: readonly ForeignBurn[], nowMs: number): ForeignTerms => {
  let perHour = 0;
  let burst = 0;
  for (const b of burns) {
    if (b.at > nowMs - FOREIGN_WINDOW_MS) {
      perHour += b.requests;
    }
    if (b.at > nowMs - FOREIGN_BURST_WINDOW_MS) {
      burst = Math.max(burst, b.requests);
    }
  }
  return { perHour, burst };
};

const foreignCap = (w: WindowSpec): number => Math.floor(FOREIGN_RESERVE_CAP_FRACTION * w.max);

// A sustained window keeps the headroom slot plus the foreign spend its period is likely to meet, capped.
const sustainedReserve = (w: WindowSpec, terms: ForeignTerms): number => {
  const scaled = Math.ceil((terms.perHour * w.periodMs) / FOREIGN_WINDOW_MS);
  const term = Math.max(scaled, terms.burst);
  return Math.max(SUSTAINED_HEADROOM, Math.min(SUSTAINED_HEADROOM + term, foreignCap(w)));
};

// A seen burst always reserves at least one slot on the shortest window.
const burstReserve = (w: WindowSpec, terms: ForeignTerms): number =>
  Math.min(terms.burst, Math.max(terms.burst > 0 ? 1 : 0, foreignCap(w)));

type Bounds = { readonly shortest: number; readonly longest: number };

// Shortest and longest by period, ties to the first window in window order.
const boundsOf = (windows: readonly WindowSpec[]): Bounds => {
  let shortest = 0;
  let longest = 0;
  windows.forEach((w, i) => {
    if (w.periodMs < (windows[shortest]?.periodMs ?? Number.POSITIVE_INFINITY)) {
      shortest = i;
    }
    if (w.periodMs > (windows[longest]?.periodMs ?? Number.NEGATIVE_INFINITY)) {
      longest = i;
    }
  });
  return { shortest, longest };
};

/** Each window's capacity for `priority`, in window order: a family grants while every live count is below it. */
export const capacityFor = (
  windows: readonly WindowSpec[],
  input: CapacityInput,
): readonly number[] => {
  const terms = foreignTerms(input.foreignBurns, input.nowMs);
  const bounds = boundsOf(windows);
  const reserved = input.priority !== 'click';
  return windows.map((w, i) => {
    let m = w.max - (i === bounds.shortest ? burstReserve(w, terms) : sustainedReserve(w, terms));
    if (reserved && i === bounds.shortest) {
      m -= RESERVE_BURST_SLOTS;
    }
    if (reserved && i === bounds.longest) {
      const fraction =
        input.priority === 'agent' ? AGENT_RESERVE_LONG_FRACTION : RESERVE_LONG_FRACTION;
      m -= Math.ceil(fraction * w.max);
    }
    return w.max > 0 ? Math.max(m, 1) : 0;
  });
};
