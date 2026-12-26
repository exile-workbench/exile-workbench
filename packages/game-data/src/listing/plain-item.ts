// S12b R26: a trade2 row GGG sends with no rarity, a cut gem or a currency item (a soul core, a rune, a Barya): its schema,
// and its item text as the recorded copies of `test/fixtures/poe2/tfx` write it (Adapter): plainKindOf, PlainItemSchemas, plainTextOf, and gemTextOf of a gem known by its name.
import { z } from 'zod';
import type { GemKind } from '../item-names.ts';
import { shown } from './listing-mods.ts';
import { classOfName, propertyLine, textOfSections } from './listing-text.ts';
import { PropertySchema, SocketSchema, type Trade2ListingRow } from './trade2-item.ts';

type Item = Trade2ListingRow['item'];

/** What the text is written from; the other members are only checked to be known ones. */
type PlainItem = Pick<
  Item,
  'typeLine' | 'ilvl' | 'frameTypeId' | 'corrupted' | 'note' | 'sockets' | 'properties'
> & {
  readonly support?: boolean;
  /** The name GGG's row gives `Twice Corrupted` (EE2 `pathofexile-trade.ts`, a recorded PoE1 row). */
  readonly doubleCorrupted?: boolean;
};

export type PlainKind = 'Gem' | 'Currency';

const SHARED = {
  typeLine: z.string(),
  ilvl: z.number(),
  frameTypeId: z.string(),
  corrupted: z.boolean().exactOptional(),
  note: z.string().exactOptional(),
  properties: z.array(PropertySchema).exactOptional(),
} as const;

/** The members no line of the text is written from. */
const UNREAD = {
  realm: z.unknown(),
  verified: z.unknown(),
  w: z.unknown(),
  h: z.unknown(),
  icon: z.unknown(),
  league: z.unknown(),
  id: z.unknown(),
  name: z.unknown(),
  baseType: z.unknown(),
  identified: z.unknown(),
  frameType: z.unknown(),
  gemSockets: z.unknown().optional(),
  socketedItems: z.unknown().optional(),
  secDescrText: z.unknown().optional(),
  gemTabs: z.unknown().optional(),
  gemBackground: z.unknown().optional(),
  gemSkill: z.unknown().optional(),
  iconTierText: z.unknown().optional(),
  descrText: z.unknown().optional(),
  // A lineage gem's, as a unique's.
  flavourText: z.unknown().optional(),
  requirements: z.unknown().optional(),
  weaponRequirements: z.unknown().optional(),
  supportGemRequirements: z.unknown().optional(),
  extended: z.unknown().optional(),
} as const;

/** A gem is strict, as gear is: an unknown member may be a state the search must name. A currency item is priced by its name alone. */
export const PlainItemSchemas: Readonly<Record<PlainKind, z.ZodType<PlainItem>>> = {
  Gem: z.strictObject({
    ...UNREAD,
    ...SHARED,
    support: z.boolean(),
    doubleCorrupted: z.boolean().exactOptional(),
    sockets: z.array(SocketSchema).exactOptional(),
  }),
  Currency: z.looseObject(SHARED),
} as const;

const KindSchema = z.looseObject({
  item: z.looseObject({
    rarity: z.undefined().optional(),
    frameTypeId: z.enum(['Gem', 'Currency']),
  }),
});

/** The kind of a row with no rarity, null for gear. */
export const plainKindOf = (raw: unknown): PlainKind | null => {
  const row = KindSchema.safeParse(raw);
  return row.success ? row.data.item.frameTypeId : null;
};

// GGG's type of the `Stack Size` property, which the copy writes in a section of its own.
const STACK_SIZE = 32;

const itemClassOf = (item: PlainItem): string => {
  if (item.frameTypeId === 'Gem') {
    // yagni: a meta gem's class line is in no recorded copy; the price check takes the kind from the name.
    return item.support === true ? 'Support Gems' : 'Skill Gems';
  }
  return classOfName(item.typeLine) ?? 'Stackable Currency';
};

/** A property with no value is the tag line (`Spell, AoE, Cold`), one with no name its value alone. */
const plainLine = (p: NonNullable<Item['properties']>[number]): string => {
  if (p.values.length === 0) {
    return shown(p.name);
  }
  return shown(p.name === '' ? p.values.map(([value]) => value).join(', ') : propertyLine(p));
};

const stateOf = (item: PlainItem): string[] => {
  if (item.doubleCorrupted === true) {
    return ['Twice Corrupted'];
  }
  return item.corrupted === true ? ['Corrupted'] : [];
};

/** The row as the item text of the same item; its requirements and what it does are left out, no search reads them. */
export const plainTextOf = (item: PlainItem): string => {
  const properties = item.properties ?? [];
  const sockets = item.sockets ?? [];
  return textOfSections([
    [`Item Class: ${itemClassOf(item)}`, `Rarity: ${item.frameTypeId}`, item.typeLine],
    properties.filter((p) => p.type === STACK_SIZE).map(plainLine),
    properties.filter((p) => p.type !== STACK_SIZE).map(plainLine),
    sockets.length === 0 ? [] : [`Sockets: ${sockets.map(() => 'G').join(' ')}`],
    item.ilvl > 0 ? [`Item Level: ${String(item.ilvl)}`] : [],
    stateOf(item),
    item.note === undefined ? [] : [`Note: ${item.note}`],
  ]);
};

/** The text of a gem the game shows by its name alone: with no level it is searched at any level. */
export const gemTextOf = (gem: {
  readonly name: string;
  readonly kind: GemKind;
  readonly level: number | null;
}): string =>
  plainTextOf({
    frameTypeId: 'Gem',
    typeLine: gem.name,
    support: gem.kind === 'support',
    ilvl: 0,
    // EE2 reads the level from the line under the tags alone (parseGem).
    properties:
      gem.level === null
        ? []
        : [
            { name: 'Skill', values: [], displayMode: 0 },
            { name: 'Level', values: [[String(gem.level), 0]], displayMode: 0 },
          ],
  });
