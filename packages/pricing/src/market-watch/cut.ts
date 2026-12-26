// The next cut (S12b R20): a hint, never a price change (`old: renderer/src/web/price-check/price-suggest/my-market-view.ts:129-158`).

const HOUR_MS = 3_600_000;

export type NextCut = {
  readonly listedHours: number;
  readonly dueInHours: number;
  readonly due: boolean;
  /** In the listing's own currency. */
  readonly target: number;
};

export const nextCut = (c: {
  readonly ask: number | null;
  readonly firstSeenMs: number;
  readonly nowMs: number;
  readonly cutPercent: number;
  readonly cutHours: number;
}): NextCut | null => {
  const { ask, cutPercent, cutHours } = c;
  if (ask === null || !Number.isFinite(ask) || ask <= 0) {
    return null;
  }
  if (!(cutPercent > 0 && cutPercent < 100) || cutHours <= 0) {
    return null;
  }
  const listedHours = Math.floor((c.nowMs - c.firstSeenMs) / HOUR_MS);
  const dueInHours = Math.max(0, cutHours - listedHours);
  // (100 - p) / 100 keeps whole percents exact: 100 * (1 - 0.9) is not 10 in binary floating point.
  return {
    listedHours,
    dueInHours,
    due: dueInHours === 0,
    target: (ask * (100 - cutPercent)) / 100,
  };
};
