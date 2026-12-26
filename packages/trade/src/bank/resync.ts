// Resync of a family's windows to one answer's headers (R5), a port of `Limiter.Resync` (`Limiter.cs:223-314`).
import type { ParsedRate, ParsedWindow } from './headers.ts';
import { createWindow, sameWindow, type LimitWindow } from './window.ts';

export type ResyncResult = {
  readonly windows: readonly LimitWindow[];
  readonly destroyed: number;
  readonly created: number;
  /** Slot rows pushed across every window: the R32 resync line's `burned`. */
  readonly burned: number;
  /** The largest per-window push: the foreign burn's `requests`, 0 = no burn (R5). */
  readonly requests: number;
};

const pushFor = (w: LimitWindow, used: number, nowMs: number): number => {
  w.prune(nowMs);
  const live = w.live(nowMs);
  // A lower server count is never corrected: our own grants are spend the server has not counted yet.
  const push = Math.max(0, Math.min(used - live, w.max - live));
  for (let i = 0; i < push; i += 1) {
    w.push(nowMs);
  }
  return push;
};

const createFrom = (row: ParsedWindow, nowMs: number): LimitWindow => {
  const w = createWindow(row);
  const inherited = Math.max(0, Math.min(row.used, row.max));
  for (let i = 0; i < inherited; i += 1) {
    w.push(nowMs);
  }
  return w;
};

/**
 * Destroys every window the answer does not publish, burns the server's excess on the kept ones and
 * creates the new ones with their inherited state. An answer without windows changes nothing (R8).
 * Kept windows mutate in place, so a second resync of one answer at one instant pushes nothing.
 */
export const resync = (
  windows: readonly LimitWindow[],
  parsed: ParsedRate,
  nowMs: number,
): ResyncResult => {
  if (parsed.windows.length === 0) {
    return { windows, destroyed: 0, created: 0, burned: 0, requests: 0 };
  }
  const kept: LimitWindow[] = [];
  let burned = 0;
  let requests = 0;
  for (const w of windows) {
    const row = parsed.windows.find((r) => sameWindow(r, w));
    if (row !== undefined) {
      const push = pushFor(w, row.used, nowMs);
      burned += push;
      requests = Math.max(requests, push);
      kept.push(w);
    }
  }
  const next = [...kept];
  for (const row of parsed.windows) {
    if (!next.some((w) => sameWindow(w, row))) {
      const w = createFrom(row, nowMs);
      burned += w.live(nowMs);
      requests = Math.max(requests, w.live(nowMs));
      next.push(w);
    }
  }
  return {
    windows: next,
    destroyed: windows.length - kept.length,
    created: next.length - kept.length,
    burned,
    requests,
  };
};
