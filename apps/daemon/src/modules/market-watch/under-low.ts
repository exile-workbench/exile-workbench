// S12b R19: since when the ask has sat at or under the band's low, read from the listing's stored runs.
import type { RunLink } from '@exile-workbench/store';

const UNDER_LOW = ['underpriced', 'unsold'] as const;

/**
 * The oldest ts of the newest unbroken streak of underpriced or unsold runs taken since the ask was indexed (a re-list
 * starts a new streak). Null for no such run, or an ask with no indexed time.
 */
export const underLowSinceOf = (
  runs: readonly Pick<RunLink, 'ts' | 'verdict'>[],
  indexedAtMs: number | null,
): number | null => {
  if (indexedAtMs === null) {
    return null;
  }
  let since: number | null = null;
  // `runs` is newest first (QueueView.runs).
  for (const run of runs) {
    if (run.ts < indexedAtMs || !UNDER_LOW.some((v) => v === run.verdict)) {
      break;
    }
    since = run.ts;
  }
  return since;
};
