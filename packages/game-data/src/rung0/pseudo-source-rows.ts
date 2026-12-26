// The item filters door's PoE2 preset rows: presetRowsOf, plus a row for each source line a hidden pseudo
// total folds away (presetRowsWithPseudoSources). Read door-only: the price read (ee2StatsOf, selectRung0Stats) and
// the PoE1 rows never parse a source's stat.
import { AGENT_PSEUDO_TAG, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import { ee2StatsOf, presetRowsOf, type Ee2Stat, type PresetRow } from './stat-selection.ts';

/** A hidden pseudo total's sources as EE2 keeps them (`ee2: parser/modifiers.ts StatSource`): type, own stat, roll. */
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
          trade: z.looseObject({ ids: z.record(z.string(), z.array(z.string())) }),
        }),
        roll: z.looseObject({ value: z.number() }).optional(),
      }),
    }),
  ),
});

type PseudoSource = z.infer<typeof PseudoSourcesSchema>['sources'][number];

const SHAPE = 'ee2 preset: a pseudo total source has an unknown shape';

const isHiddenPseudo = (stat: Ee2Stat): boolean =>
  stat.tag === AGENT_PSEUDO_TAG && stat.hidden !== undefined && stat.hidden !== '';

/**
 * Each source as a row: the trade ids of its modifier's type from the source's own stat, the total's hide reason, the
 * source's roll as the value; a trade id another row (or an earlier source) already has gives none.
 */
const sourceRows = (
  sources: readonly PseudoSource[],
  hidden: string | undefined,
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
    };
    return presetRowsOf([stat]).map((row) => ({ ...row, value: own.roll?.value ?? null }));
  });

/**
 * The preset's rows with a trade id (`presetRowsOf`), each hidden pseudo total followed by its sources' rows: the
 * total folds its lines away (`ee2: filters/pseudo/index.ts filterPseudo`), so no other row names them. A source of
 * another shape is the error, never a row left out in silence (TS-ERR-8).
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
    if (isHiddenPseudo(stat)) {
      const own = PseudoSourcesSchema.safeParse(raw[i]);
      if (!own.success) {
        return { ok: false, error: SHAPE };
      }
      rows.push(...sourceRows(own.data.sources, stat.hidden, taken));
    }
  }
  return { ok: true, value: rows };
};
