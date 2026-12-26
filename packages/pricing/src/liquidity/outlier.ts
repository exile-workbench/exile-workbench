// S13 R6: the old modified z-score outlier verdict over a key's accepted history (`Store/ArchiveMath.cs:20-90`).
import { median as sortedMedian } from '../numbers/robust.ts';

/** Below this many history ratios there is nothing to judge against. */
export const MIN_HISTORY = 5;
const MODIFIED_Z = 0.6745;
const MEAN_Z = 0.7979;
const Z_LIMIT = 3.5;
/** A flat history judges by relative distance only. */
const FACTOR_LIMIT = 5;

/** The median of a copy, the mean of the two middle values on an even count, 0 when empty. */
export const median = (values: readonly number[]): number =>
  sortedMedian([...values].sort((a, b) => a - b));

type OutlierVerdict =
  { readonly outlier: false } | { readonly outlier: true; readonly median: number };

/** R6's three tests in order: the MAD z-score, the mean-deviation z-score, then the flat-history factor. */
export const outlierVerdict = (history: readonly number[], ratio: number): OutlierVerdict => {
  if (history.length < MIN_HISTORY) {
    return { outlier: false };
  }
  const center = median(history);
  if (center <= 0) {
    return { outlier: false };
  }
  const deviations = history.map((value) => Math.abs(value - center));
  const mad = median(deviations);
  let outlier: boolean;
  if (mad > 0) {
    outlier = Math.abs((MODIFIED_Z * (ratio - center)) / mad) > Z_LIMIT;
  } else {
    const meanAd = deviations.reduce((sum, value) => sum + value, 0) / history.length;
    outlier =
      meanAd > 0
        ? Math.abs((MEAN_Z * (ratio - center)) / meanAd) > Z_LIMIT
        : Math.max(ratio / center, center / ratio) > FACTOR_LIMIT;
  }
  return outlier ? { outlier: true, median: center } : { outlier: false };
};
