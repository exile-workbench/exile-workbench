// S6 R18: the rung-0 stat selection over the active preset's searchable rows, the old `cloneStats` then
// `unimpose` kept list, written new from that behaviour: selectRung0Stats.
import type { Result } from '@exile-workbench/contracts';
import { isCoarseRoll } from '@exile-workbench/contracts/coarse-roll';
import type { PricingInput } from '@exile-workbench/pricing';
import { z } from 'zod';

type StatFilter = PricingInput['stats'][number];

type RollEnd = number | '' | undefined;

/** The members of EE2's `StatFilter` the selection reads (`filters/interfaces.ts:133-153`). */
export type Ee2Stat = {
  readonly tradeId?: readonly string[] | undefined;
  readonly statRef: string;
  readonly text: string;
  readonly tag: string;
  readonly sources: readonly {
    readonly modifier: {
      readonly info: { readonly tier?: number | undefined; readonly name?: string | undefined };
    };
  }[];
  readonly roll?:
    | {
        readonly min?: RollEnd;
        readonly max?: RollEnd;
        readonly dp: boolean;
        readonly tradeInvert?: boolean | undefined;
        readonly goodness?: number | undefined;
        /** The roll itself; APT keeps it where it clears a constant roll's bounds (`apt: interfaces.ts:130`). */
        readonly value?: number | undefined;
      }
    | undefined;
  readonly option?: { readonly value: number } | undefined;
  readonly hidden?: string | undefined;
  readonly disabled: boolean;
};

const RollEndSchema = z.union([z.number(), z.literal('')]).optional();

const Ee2StatSchema: z.ZodType<Ee2Stat> = z.looseObject({
  tradeId: z.array(z.string()).optional(),
  statRef: z.string(),
  text: z.string(),
  tag: z.string(),
  sources: z.array(
    z.looseObject({
      modifier: z.looseObject({
        info: z.looseObject({ tier: z.number().optional(), name: z.string().optional() }),
      }),
    }),
  ),
  roll: z
    .looseObject({
      min: RollEndSchema,
      max: RollEndSchema,
      // EE2 1631ee20 writes 2 (exact hundredths) on the weapon crit pseudo; any other dp is a boolean.
      dp: z.union([z.boolean(), z.number().transform((places) => places > 0)]),
      tradeInvert: z.boolean().optional(),
      goodness: z.number().optional(),
      value: z.number().optional(),
    })
    .optional(),
  option: z.looseObject({ value: z.union([z.number(), z.nan()]) }).optional(),
  hidden: z.string().optional(),
  disabled: z.boolean(),
});

/** The preset's stat rows narrowed to what the selection reads. */
export const ee2StatsOf = (rows: readonly unknown[]): Result<Ee2Stat[], string> => {
  const parsed = z.array(Ee2StatSchema).safeParse(rows);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: 'ee2 preset: a stat row has an unknown shape' };
};

const FRACTURED = 'fractured';
const PROPERTY = 'property';

const isHidden = (stat: Ee2Stat): boolean => stat.hidden !== undefined && stat.hidden !== '';

const rollEnd = (end: RollEnd): number | null => (typeof end === 'number' ? end : null);

/**
 * R18 (25.12.2026): EE2 and APT loosen a roll by 10 % and round down, so +2 became +1, half of it, and was priced as +1. A
 * min they put one step under a coarse roll is the roll itself, theirs kept beside it for an empty search (S4 R13).
 */
const rollMins = ({
  min,
  value,
  dp,
}: NonNullable<Ee2Stat['roll']>): Pick<NonNullable<StatFilter['roll']>, 'min' | 'looseMin'> =>
  value !== undefined && min === value - 1 && isCoarseRoll({ roll: value, dp })
    ? { min: value, looseMin: min }
    : { min: rollEnd(min) };

/** A finite option value, -0 as 0 (the old JSON round trip wrote NaN as null). */
const optionOf = (stat: Ee2Stat): number | null =>
  stat.option !== undefined && Number.isFinite(stat.option.value) ? stat.option.value + 0 : null;

const toStatFilter = (stat: Ee2Stat, tradeIds: readonly string[]): StatFilter => ({
  tradeIds: [...tradeIds],
  text: stat.text,
  statRef: stat.statRef,
  tag: stat.tag,
  roll:
    stat.roll === undefined
      ? null
      : {
          ...rollMins(stat.roll),
          max: rollEnd(stat.roll.max),
          dp: stat.roll.dp,
          tradeInvert: stat.roll.tradeInvert ?? false,
          goodness: stat.roll.goodness ?? null,
        },
  option: optionOf(stat),
  sourceTiers: stat.sources.map((source) => source.modifier.info.tier ?? null),
  // S13 R24: each source's modifier name beside its tier, in source order.
  sourceNames: stat.sources.map((source) => source.modifier.info.name ?? null),
  hidden: false,
  disabled: false,
});

/**
 * A preset row with a trade id, EE2's reason for hiding it (`filters.hide_const_roll`, null when shown) and its roll's
 * value (null when none): a constant roll keeps only its value (`apt: create-stat-filters.ts:376-381`).
 */
export type PresetRow = {
  readonly stat: StatFilter;
  readonly hidden: string | null;
  readonly value: number | null;
};

/**
 * Every preset row with a trade id, the hidden ones and an exact search's left-out ones included, in the
 * preset's order. The agent item filters door maps a line by it; no price search reads it.
 */
export const presetRowsOf = (stats: readonly Ee2Stat[]): PresetRow[] =>
  stats.flatMap((stat) =>
    stat.tradeId !== undefined && stat.tradeId.length > 0
      ? [
          {
            stat: toStatFilter(stat, stat.tradeId),
            hidden: isHidden(stat) ? (stat.hidden ?? null) : null,
            value: stat.roll?.value ?? null,
          },
        ]
      : [],
  );

/**
 * The rows rung 0 searches, in the preset's order (S4's drop order reads it): only rows with a trade id;
 * a fractured row is always searched by its own id, though EE2 hides it inside a total (the user,
 * 23.12.2026: the fractured id is the market), and replaces a visible non-fractured twin of its stat ref;
 * other hidden rows and property rows EE2 disabled stay out; every kept row is enabled. The old
 * `unimpose` was withdrawn as a no-op, so the kept list is final.
 */
export const selectRung0Stats = (stats: readonly Ee2Stat[]): StatFilter[] => {
  const searchable = stats.flatMap((stat) =>
    stat.tradeId !== undefined && stat.tradeId.length > 0 ? [{ stat, tradeIds: stat.tradeId }] : [],
  );
  const pinned = new Set(
    searchable
      .filter(({ stat }) => isHidden(stat) && stat.tag === FRACTURED)
      .map(({ stat }) => stat.statRef),
  );
  return searchable
    .filter(
      ({ stat }) =>
        stat.tag === FRACTURED ||
        (!isHidden(stat) && !(stat.tag === PROPERTY && stat.disabled) && !pinned.has(stat.statRef)),
    )
    .map(({ stat, tradeIds }) => toStatFilter(stat, tradeIds));
};
