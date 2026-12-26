// The item filters door's preset rows of both games: presetRowsOf, plus a row for each source line a pseudo
// total folds away (presetRowsWithPseudoSources). Read door-only: the price read (ee2StatsOf, selectRung0Stats)
// never parses a source's stat.
import { AGENT_PSEUDO_TAG, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import { ee2StatsOf, presetRowsOf, type Ee2Stat, type PresetRow } from './stat-selection.ts';

/** A pseudo total's sources as EE2 and APT keep them (`ee2: parser/modifiers.ts StatSource`): type, own stat, roll. */
const PseudoSourcesSchema = z.looseObject({
  sources: z.array(
    z.looseObject({
      modifier: z.looseObject({
        info: z.looseObject({
          type: z.string(),
          name: z.string().optional(),
          tier: z.number().optional(),
        }),
      }),
      stat: z.looseObject({
        stat: z.looseObject({
          ref: z.string(),
          trade: z.looseObject({
            ids: z.record(z.string(), z.array(z.string())),
            inverted: z.boolean().optional(),
          }),
        }),
        roll: z.looseObject({ value: z.number() }).optional(),
      }),
    }),
  ),
});

type PseudoSource = z.infer<typeof PseudoSourcesSchema>['sources'][number];

const SHAPE = 'ee2 preset: a pseudo total source has an unknown shape';

/**
 * Each source as a row: the trade ids of its modifier's type from the source's own stat, the total's hide reason, the
 * source's roll as the value, and as the least one where the total has a least too (a constant roll has none, nor has
 * its line); a trade id another row (or an earlier source) already has gives none.
 */
const sourceRows = (
  sources: readonly PseudoSource[],
  { hidden, roll }: Ee2Stat,
  taken: Set<string>,
): PresetRow[] =>
  sources.flatMap(({ modifier, stat: own }): PresetRow[] => {
    const { type, name, tier } = modifier.info;
    const tradeIds = own.stat.trade.ids[type] ?? [];
    if (tradeIds.length === 0 || tradeIds.some((id) => taken.has(id))) {
      return [];
    }
    tradeIds.forEach((id) => taken.add(id));
    const stat: Ee2Stat = {
      tradeId: tradeIds,
      statRef: own.stat.ref,
      text: own.stat.ref,
      tag: type,
      sources: [{ modifier: { info: { name, tier } } }],
      hidden,
      disabled: true,
      ...(own.roll === undefined
        ? {}
        : {
            roll: {
              ...(typeof roll?.min === 'number' ? { min: own.roll.value } : {}),
              ...{ value: own.roll.value, dp: false, tradeInvert: own.stat.trade.inverted },
            },
          }),
    };
    return presetRowsOf([stat]);
  });

/**
 * The preset's rows with a trade id (`presetRowsOf`), each pseudo total followed by its sources' rows: the total
 * folds its lines away (`filterPseudo` of `ee2` and `apt: filters/pseudo/index.ts`), so no other row names them, and
 * another line can fill it. A source of another shape is the error, never a row left out in silence.
 */
export const presetRowsWithPseudoSources = (
  raw: readonly unknown[],
): Result<PresetRow[], string> => {
  const parsed = ee2StatsOf(raw);
  if (!parsed.ok) {
    return parsed;
  }
  const taken = new Set(parsed.value.flatMap((stat) => stat.tradeId ?? []));
  const rows: PresetRow[] = [];
  for (const [i, stat] of parsed.value.entries()) {
    rows.push(...presetRowsOf([stat]));
    if (stat.tag === AGENT_PSEUDO_TAG) {
      const own = PseudoSourcesSchema.safeParse(raw[i]);
      if (!own.success) {
        return { ok: false, error: SHAPE };
      }
      rows.push(...sourceRows(own.data.sources, stat, taken));
    }
  }
  return { ok: true, value: rows };
};
