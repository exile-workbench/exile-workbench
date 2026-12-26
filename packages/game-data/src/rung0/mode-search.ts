// What each rung-0 mode searches (S6 R16, S19 R5): the shown rows the ladder cannot send, and the filters and rows of each path: shownWithoutTradeId, searchOfMode.
import type { PricingInput } from '@exile-workbench/pricing';
import type { ModeChoice } from './mode.ts';
import type { PresetInput } from './preset-input.ts';
import { exactFilters, searchFiltersOf } from './search-filters.ts';
import { ee2StatsOf } from './stat-selection.ts';

type Filters = PricingInput['filters'];
type Stat = PricingInput['stats'][number];

/** The text of every shown preset row with no trade2 id. */
export const shownWithoutTradeId = (preset: PresetInput): string[] => {
  const rows = ee2StatsOf(preset.presetStats);
  return rows.ok
    ? rows.value
        .filter(
          (r) => (r.hidden === undefined || r.hidden === '') && (r.tradeId ?? []).length === 0,
        )
        .map((r) => r.text)
    : [];
};

/** The rows and filters each mode's search carries (old Poe2Rung0Pipeline per path); `rarity` is EE2's ItemRarity or ''. */
export const searchOfMode = (
  choice: ModeChoice,
  rarity: string,
  parts: {
    readonly filters: Filters;
    readonly preset: PresetInput;
    readonly waystone: readonly Stat[];
  },
): { filters: Filters; stats: readonly Stat[] } => {
  switch (choice.path) {
    case 'ladder':
      return { filters: searchFiltersOf(parts.filters), stats: parts.preset.stats };
    case 'unidentified-unique':
    case 'unidentified':
      return { filters: exactFilters(parts.filters, rarity), stats: [] };
    case 'waystone':
      return {
        filters: exactFilters(searchFiltersOf(parts.filters), rarity),
        stats: parts.waystone,
      };
    case 'base':
    case 'unique-by-name':
      return { filters: exactFilters(searchFiltersOf(parts.filters), rarity), stats: [] };
  }
};
