// The durability decision rule (S9 R39, AC59): pure, so the measurement program's verdict is tested without ever running it.

/** The true arm's numbers, monotonic ms. */
export type DurabilityNumbers = {
  readonly putP99: number;
  readonly putMax: number;
  readonly batchP99: number;
};

// S5 R20's putDurable bound (S5:328).
const PUT_P99_MAX_MS = 60;
// S2 R24's 250 ms race (S2:102).
const PUT_MAX_MS = 250;
// S5's batch budget, 50 ms p99 (S5:328).
const BATCH_P99_MAX_MS = 50;

/** 0 = switch `store.durableFull` on, 1 = keep it off. A NaN or infinite number fails. */
export const decide = (numbers: DurabilityNumbers): 0 | 1 =>
  numbers.putP99 <= PUT_P99_MAX_MS &&
  numbers.putMax <= PUT_MAX_MS &&
  numbers.batchP99 <= BATCH_P99_MAX_MS
    ? 0
    : 1;

/** The nearest-rank `p`th percentile (0 < p <= 100) of `samples`, NaN for no samples. */
export const percentile = (samples: readonly number[], p: number): number => {
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? Number.NaN;
};
