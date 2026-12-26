// The PoE1 rung-0 stats: APT's active-preset rows, groups set aside, through the one selection of both games
// (`rung0/stat-selection.ts` selectRung0Stats, called, never copied): poe1Rung0Stats.
import type { Result } from '@exile-workbench/contracts';
import type { PricingInput } from '@exile-workbench/pricing';
import { ee2StatsOf, selectRung0Stats } from '../rung0/stat-selection.ts';

/** APT's `FilterGroup` (`not`, `one`, `mercenary`): a row the old `cloneStats` never read as a stat. */
const isGroup = (row: unknown): boolean =>
  typeof row === 'object' && row !== null && typeof Reflect.get(row, 'group') === 'string';

/** The rows rung 0 searches: APT's `StatFilter` rows narrowed as EE2's are (the same members), then the shared rule. */
export const poe1Rung0Stats = (
  presetStats: readonly unknown[],
): Result<PricingInput['stats'], string> => {
  const rows = ee2StatsOf(presetStats.filter((row) => !isGroup(row)));
  return rows.ok ? { ok: true, value: selectRung0Stats(rows.value) } : rows;
};
