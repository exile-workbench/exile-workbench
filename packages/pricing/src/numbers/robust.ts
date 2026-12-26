// R26, R27: the interpolated median, the R type 7 quantile and the MAD outlier filter.
import { MAD_SCALE, MODIFIED_Z_CUTOFF } from '../constants.ts';

/** An ask the MAD filter reads: its listing id and its chaos value. */
export type RobustAsk = {
  readonly id: string;
  readonly chaos: number;
};

const ascending = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b);

/** The interpolated median of an ascending list, 0 for an empty one (`RobustStats.cs:19-33`). */
export const median = (sorted: readonly number[]): number => {
  const n = sorted.length;
  if (n === 0) {
    return 0;
  }
  const mid = Math.floor(n / 2);
  const upper = sorted[mid] ?? Number.NaN;
  if (n % 2 !== 0) {
    return upper;
  }
  const lower = sorted[mid - 1] ?? Number.NaN;
  return (lower + upper) / 2;
};

/**
 * The R type 7 quantile of a non-empty ascending list, in R27's operation order:
 * `pos = (n - 1) * p`, `lo = floor(pos)`, `hi = min(n - 1, lo + 1)`, `v[lo] + (pos - lo) * (v[hi] - v[lo])`.
 */
export const quantile = (sorted: readonly number[], p: number): number => {
  const n = sorted.length;
  if (n === 0) {
    throw new RangeError('quantile of an empty list');
  }
  const pos = (n - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, lo + 1);
  const vLo = sorted[lo] ?? Number.NaN;
  const vHi = sorted[hi] ?? Number.NaN;
  return vLo + (pos - lo) * (vHi - vLo);
};

/**
 * Keeps every ask when the MAD is exactly 0, else an ask iff
 * `Math.abs((MAD_SCALE * (x - median)) / MAD) <= MODIFIED_Z_CUTOFF` (R26). Kept keeps input order.
 * Rejected is every ask whose listing id is not a kept id, in input order.
 */
export const madFilter = <T extends RobustAsk>(
  asks: readonly T[],
): { readonly kept: T[]; readonly rejected: T[] } => {
  const values = asks.map((ask) => ask.chaos);
  const centre = median(ascending(values));
  const mad = median(ascending(values.map((x) => Math.abs(x - centre))));
  const kept =
    mad === 0
      ? [...asks]
      : asks.filter(
          (ask) => Math.abs((MAD_SCALE * (ask.chaos - centre)) / mad) <= MODIFIED_Z_CUTOFF,
        );
  const keptIds = new Set(kept.map((ask) => ask.id));
  const rejected = asks.filter((ask) => !keptIds.has(ask.id));
  return { kept, rejected };
};
