// The active preset EE2's createPresets makes with the pricing run's trade options, and the rung-0 stats the
// PricingInput carries from it: presetInput.
import type { CurrencyId, LeagueId, Result } from '@exile-workbench/contracts';
import type { PricingInput } from '@exile-workbench/pricing';
import { z } from 'zod';
import { ee2StatsOf, selectRung0Stats } from './stat-selection.ts';

/** The daemon settings section `price.trade`. */
export type TradeOptions = {
  readonly collapse: 'api' | 'app';
  readonly currency: CurrencyId | null;
  readonly listed: string | null;
};

type CreatePresets = (item: unknown, opts: unknown) => unknown;

type PresetRequest = {
  readonly item: unknown;
  readonly trade: TradeOptions;
  readonly league: LeagueId;
};

export type PresetInput = {
  /** EE2's `ItemFilters` of the active preset, as built. */
  readonly filters: unknown;
  /** The active preset's stat rows, as built. */
  readonly presetStats: readonly unknown[];
  /** The rung-0 selection, empty for a plain base and a waystone (`searchOfMode` gives them their rows). */
  readonly stats: PricingInput['stats'];
};

const PresetsSchema = z.looseObject({
  active: z.string(),
  presets: z.array(
    z.looseObject({ id: z.string(), filters: z.unknown(), stats: z.array(z.unknown()) }),
  ),
});

// A gem has no rarity: EE2 reads `Rarity: Gem` as its category (Parser.ts:603-605), one of its GEM set (meta.ts:149-154).
const ItemSchema = z.union([
  z.looseObject({ rarity: z.string(), category: z.string().optional() }),
  z.looseObject({ rarity: z.undefined(), category: z.enum(['Gem', 'Support Gem', 'Meta Gem']) }),
]);

const WAYSTONE = 'Map';
const TABLET = 'TowerAugment';

/** The createPresets options: the pricing run's trade options, instant buyout only, the old harness's `OPTS` otherwise. */
const presetOptions = (req: PresetRequest) => ({
  league: req.league,
  currency: req.trade.currency ?? undefined,
  listingType: 'securable',
  collapseListings: req.trade.collapse,
  activateStockFilter: false,
  searchStatRange: 10,
  useEn: true,
  defaultAllSelected: false,
});

/** A normal base other than a waystone or a tablet, and the waystone path, carry no selected stat. */
const carriesOwnRows = (item: z.infer<typeof ItemSchema>): boolean =>
  item.category === WAYSTONE || (item.rarity === 'Normal' && item.category !== TABLET);

export const presetInput = (
  createPresets: CreatePresets,
  req: PresetRequest,
): Result<PresetInput, string> => {
  const item = ItemSchema.safeParse(req.item);
  if (!item.success) {
    return { ok: false, error: 'ee2 preset: the parsed item has no rarity' };
  }
  const made = PresetsSchema.safeParse(createPresets(req.item, presetOptions(req)));
  if (!made.success) {
    return { ok: false, error: 'ee2 preset: createPresets answered an unknown shape' };
  }
  const preset = made.data.presets.find((p) => p.id === made.data.active);
  if (preset === undefined) {
    return { ok: false, error: `ee2 preset: no preset ${made.data.active}` };
  }
  const rows = ee2StatsOf(preset.stats);
  if (!rows.ok) {
    return rows;
  }
  return {
    ok: true,
    value: {
      filters: preset.filters,
      presetStats: preset.stats,
      stats: carriesOwnRows(item.data) ? [] : selectRung0Stats(rows.value),
    },
  };
};
