// The PoE1 active preset (S23 R11, R14): APT's createPresets with S4's trade options and the old harness's options,
// the preset's filters kept whole for APT's createTradeRequest and its rung-0 stats: poe1PresetInput, foulbornText, aptCopyText.
import type { LeagueId, Result } from '@exile-workbench/contracts';
import { undecoratedName } from '@exile-workbench/contracts/foulborn';
import type { PricingInput } from '@exile-workbench/pricing';
import { z } from 'zod';
import type { AptCore } from '../apt/core.ts';
import type { TradeOptions } from '../rung0/preset-input.ts';
import { poe1Rung0Stats } from './stat-selection.ts';

type PresetRequest = {
  readonly item: unknown;
  readonly trade: TradeOptions;
  readonly league: LeagueId;
};

type Poe1PresetInput = {
  /** APT's `ItemFilters` of the active preset, as built. */
  readonly aptFilters: unknown;
  /** The active preset's rows, as built. */
  readonly presetStats: readonly unknown[];
  readonly stats: PricingInput['stats'];
};

const PresetsSchema = z.looseObject({
  active: z.string(),
  presets: z.array(
    z.looseObject({ id: z.string(), filters: z.unknown(), stats: z.array(z.unknown()) }),
  ),
});

/**
 * R11: `searchStatRange` 10, `defaultAllSelected` false, `useEn` true; `merchantOnly` on, so APT's own status rule
 * (`apt: pathofexile-trade.ts:276-279`) answers `securable` (X82).
 */
const presetOptions = (req: PresetRequest) => ({
  league: req.league,
  currency: req.trade.currency,
  merchantOnly: true,
  collapseListings: req.trade.collapse,
  activateStockFilter: false,
  searchStatRange: 10,
  useEn: true,
  defaultAllSelected: false,
});

/** A createPresets throw as the item's refusal text, its message kept. */
const threw = (error: unknown): Result<never, string> => ({
  ok: false,
  error: `apt preset: createPresets threw: ${error instanceof Error ? error.message : String(error)}`,
});

export const poe1PresetInput = (
  core: Pick<AptCore, 'createPresets'>,
  req: PresetRequest,
): Result<Poe1PresetInput, string> => {
  let presets: unknown;
  try {
    presets = core.createPresets(req.item, presetOptions(req));
  } catch (error: unknown) {
    // APT's own window throws here too (a stat line with no translation): the item is refused, never the daemon.
    return threw(error);
  }
  const made = PresetsSchema.safeParse(presets);
  if (!made.success) {
    return { ok: false, error: 'apt preset: createPresets answered an unknown shape' };
  }
  const preset = made.data.presets.find((p) => p.id === made.data.active);
  if (preset === undefined) {
    return { ok: false, error: `apt preset: no preset ${made.data.active}` };
  }
  const stats = poe1Rung0Stats(preset.stats);
  return stats.ok
    ? {
        ok: true,
        value: { aptFilters: preset.filters, presetStats: preset.stats, stats: stats.value },
      }
    : stats;
};

/**
 * R14: the copy with a Foulborn name's U+00A0 read as the U+0020 APT strips (its `FOULBORN_NAME` reads no other,
 * `apt: client_strings.js`), so both search the undecorated name.
 */
export const foulbornText = (itemText: string): string =>
  itemText
    .split('\n')
    .map((line) => {
      const bare = undecoratedName(line);
      return bare === line ? line : `Foulborn ${bare}`;
    })
    .join('\n');

/** A stat line's fractured mark (`ee2: advanced-mod-desc.ts` FRACTURED_LINE); APT cuts only scourge, enchant and implicit. */
const FRACTURED_MARK = / \(fractured\)(?=\r?$)/gmu;

/**
 * The copy as APT reads it (S23 R11, R14): `foulbornText`, and a line's fractured mark cut, so the line matches its stat
 * (the `{ Fractured ... Modifier }` header already types it).
 */
export const aptCopyText = (itemText: string): string =>
  foulbornText(itemText).replace(FRACTURED_MARK, '');
