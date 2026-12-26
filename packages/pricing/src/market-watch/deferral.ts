// The market-watch deferral (S12b R7): 2 intervals after a first miss, doubling, capped at 32 intervals.

const CAP_INTERVALS = 32;

/** `misses` is the count after this miss. A negative or non-integer count reads as 0 (failure matrix). */
export const deferredUntilOf = (d: {
  readonly misses: number;
  readonly intervalMs: number;
  readonly nowMs: number;
}): number => {
  const misses = Number.isInteger(d.misses) && d.misses >= 0 ? d.misses : 0;
  return d.nowMs + Math.min(d.intervalMs * 2 * 2 ** (misses - 1), d.intervalMs * CAP_INTERVALS);
};
