// splitDense (S23 R26, R27): poe.ninja's PoE1 dense overview split into APT's namespaces
// (`apt: renderer/src/web/background/Prices.ts:163-225` NAMESPACE_MAP). A pure function over the stored body text.
import {
  NinjaPoe1DenseSchema,
  parseJsonText,
  type NinjaPoe1Line,
} from '@exile-workbench/contracts';

/** APT's block marker: a body without it holds no database (`Prices.ts:207`). */
const NINJA_OVERVIEW = '{"type":"';

/** `Prices.ts:165-202`: block type -> APT namespace; a type not listed is not supported. */
const NAMESPACE_OF: Readonly<Record<string, string>> = {
  Currency: 'ITEM',
  Fragment: 'ITEM',
  DeliriumOrb: 'ITEM',
  Artifact: 'ITEM',
  BaseType: 'ITEM',
  Fossil: 'ITEM',
  Resonator: 'ITEM',
  Incubator: 'ITEM',
  Oil: 'ITEM',
  Vial: 'ITEM',
  Invitation: 'ITEM',
  BlightedMap: 'ITEM',
  BlightRavagedMap: 'ITEM',
  Essence: 'ITEM',
  Map: 'ITEM',
  Tattoo: 'ITEM',
  Omen: 'ITEM',
  Coffin: 'ITEM',
  AllflameEmber: 'ITEM',
  DjinnCoin: 'ITEM',
  Astrolabe: 'ITEM',
  Runegraft: 'ITEM',
  Ducat: 'ITEM',
  EnshroudingCrystal: 'ITEM',
  Corpse: 'ITEM',
  Thread: 'ITEM',
  DivinationCard: 'DIVINATION_CARD',
  Beast: 'CAPTURED_BEAST',
  UniqueJewel: 'UNIQUE',
  UniqueFlask: 'UNIQUE',
  UniqueWeapon: 'UNIQUE',
  UniqueArmour: 'UNIQUE',
  UniqueAccessory: 'UNIQUE',
  UniqueMap: 'UNIQUE',
  UniqueRelic: 'UNIQUE',
  UniqueTincture: 'UNIQUE',
  SkillGem: 'GEM',
} as const;

/** The split pass: namespace -> its lines in block order, and the supported block types it held. */
export type DenseSplit = {
  readonly lines: ReadonlyMap<string, readonly NinjaPoe1Line[]>;
  readonly types: readonly string[];
};

const EMPTY: DenseSplit = { lines: new Map(), types: [] } as const;

/** The supported blocks of the body; an unreadable body or one without the marker splits into none. */
export const splitDense = (body: string): DenseSplit => {
  if (!body.includes(NINJA_OVERVIEW)) {
    return EMPTY;
  }
  const json = parseJsonText(body);
  const parsed = json.ok ? NinjaPoe1DenseSchema.safeParse(json.value) : null;
  if (parsed?.success !== true) {
    return EMPTY;
  }
  const lines = new Map<string, NinjaPoe1Line[]>();
  const types: string[] = [];
  for (const block of parsed.data.itemOverviews) {
    const ns = NAMESPACE_OF[block.type];
    if (ns !== undefined) {
      lines.set(ns, [...(lines.get(ns) ?? []), ...block.lines]);
      types.push(block.type);
    }
  }
  return { lines, types };
};

/** `Prices.ts` findPriceByQuery: the first line of the namespace with the name and variant (none when absent). */
export const findLine = (
  split: DenseSplit,
  query: { readonly ns: string; readonly name: string; readonly variant: string | null },
): NinjaPoe1Line | null =>
  split.lines
    .get(query.ns)
    ?.find((line) => line.name === query.name && (line.variant ?? null) === query.variant) ?? null;
