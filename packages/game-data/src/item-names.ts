// The names a screen can show (S39 R10): every item, unique, gem and divination card of an items table with its kind, its trade tag and a unique's bases: itemNamesOf.
import { CurrencyIdSchema, type CurrencyId } from '@exile-workbench/contracts';
import { doLinesVary } from '@exile-workbench/contracts/lines-vary';
import { z } from 'zod';

/** The table's namespaces a price can be asked for, as kinds; areas, beasts and builds are none of them. */
const KIND_OF = {
  ITEM: 'item',
  UNIQUE: 'unique',
  GEM: 'gem',
  DIVINATION_CARD: 'card',
} as const;

/** What the game's reward list calls a gem: `Skill: ` (a meta gem too) or `Support: `. */
export type GemKind = 'skill' | 'support';

const gemKindOf = (category: string | undefined): GemKind | null => {
  switch (category) {
    case 'Active Skill Gem':
    case 'MetaSkillGem':
      return 'skill';
    case 'Support Skill Gem':
      return 'support';
    case undefined:
    default:
      return null;
  }
};

export type ItemName = {
  /** The name as the game shows it; `refName` is the one prices are keyed by. */
  readonly name: string;
  readonly refName: string;
  readonly kind: 'item' | 'unique' | 'gem' | 'card';
  readonly tradeTag: CurrencyId | null;
  /** A unique's bases in table order, empty for any other kind. */
  readonly bases: readonly string[];
  /** A PoE2 gem's kinds: both where a skill and a support share the name. */
  readonly gem?: readonly GemKind[];
  /** A unique whose lines differ from copy to copy: its table names the ones every copy has, or `doLinesVary` knows it. */
  readonly linesVary?: true;
};

const RecordSchema = z.looseObject({
  name: z.string().min(1),
  refName: z.string().min(1),
  namespace: z.enum(['ITEM', 'UNIQUE', 'GEM', 'DIVINATION_CARD']),
  tradeTag: CurrencyIdSchema.optional(),
  craftable: z.looseObject({ category: z.string().optional() }).optional(),
  unique: z
    .looseObject({ base: z.string(), fixedStats: z.array(z.string()).optional() })
    .optional(),
});

const gemOf = (same: readonly z.infer<typeof RecordSchema>[]): Pick<ItemName, 'gem'> => {
  const kinds = same.flatMap(({ craftable }) => gemKindOf(craftable?.category) ?? []);
  return kinds.length === 0 ? {} : { gem: [...new Set(kinds)] };
};

/** One entry per kind and name in table order; a record with no name or of another namespace is no name to read. */
export const itemNamesOf = (records: readonly unknown[]): readonly ItemName[] => {
  const named = records.flatMap((record) => {
    const parsed = RecordSchema.safeParse(record);
    return parsed.success ? [parsed.data] : [];
  });
  const groups = Map.groupBy(named, (r) => `${r.namespace}|${r.name}|${r.refName}`);
  return [...groups.values()].flatMap((same) => {
    const [first] = same;
    return first === undefined
      ? []
      : [
          {
            name: first.name,
            refName: first.refName,
            kind: KIND_OF[first.namespace],
            tradeTag: same.find((r) => r.tradeTag !== undefined)?.tradeTag ?? null,
            bases: [
              ...new Set(same.flatMap((r) => (r.unique === undefined ? [] : [r.unique.base]))),
            ],
            ...gemOf(same),
            ...(same.some(doLinesVary) ? { linesVary: true } : {}),
          },
        ];
  });
};
