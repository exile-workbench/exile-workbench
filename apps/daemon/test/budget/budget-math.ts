// The budget tests' pure math (S7 R16, R17): the start median and p100, the WorkingSet64 parse and the memory verdict.
// Tested in game-closed.test.ts, outside the budget leg, so they run while the game runs.

// R17's MB is the binary megabyte (MiB, owner decision): 150 MB = 150 * 1024 * 1024 = 157286400 bytes.
export const MB = 1024 * 1024;

export type Budget = {
  readonly median: number;
  readonly p100: number;
  readonly ok: boolean;
  readonly line: string;
};

/** The middle value of an odd-length sample, the mean of the two middle values of an even one. */
export const median = (samples: readonly number[]): number => {
  if (samples.length === 0) {
    throw new Error('median of no samples');
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? Number.NaN;
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? Number.NaN) + upper) / 2;
};

/** The worst sample. */
export const p100 = (samples: readonly number[]): number => Math.max(...samples);

/** Judges one series against the ceiling and words the line the test prints. */
export const judgeStarts = (
  label: string,
  samples: readonly number[],
  ceilingMs: number,
): Budget => {
  const mid = median(samples);
  const worst = p100(samples);
  const ok = mid <= ceilingMs;
  const verdict = ok ? 'within' : 'over';
  const line = `start budget ${label}: median ${mid.toFixed(0)} ms ${verdict} ${String(ceilingMs)} ms, p100 ${worst.toFixed(0)} ms, samples [${samples.map((s) => s.toFixed(0)).join(', ')}]`;
  return { median: mid, p100: worst, ok, line };
};

/** The WorkingSet64 PowerShell prints: one non-negative integer of bytes, anything else is refused. */
export const parseWorkingSet = (stdout: string): number => {
  const digits = /^\s*(\d+)\s*$/u.exec(stdout)?.[1];
  if (digits === undefined) {
    throw new Error(`WorkingSet64 is not a byte count: ${JSON.stringify(stdout)}`);
  }
  return Number(digits);
};

export type Judged = { readonly mb: number; readonly ok: boolean; readonly line: string };

/** Judges a working set in bytes against the ceiling in MB and words the line the test prints. */
export const judgeMemory = (bytes: number, ceilingMb: number): Judged => {
  const mb = bytes / MB;
  const ok = mb <= ceilingMb;
  const verdict = ok ? 'within' : 'over';
  return {
    mb,
    ok,
    line: `memory budget: working set ${mb.toFixed(1)} MB (${String(bytes)} bytes) ${verdict} ${String(ceilingMb)} MB`,
  };
};
