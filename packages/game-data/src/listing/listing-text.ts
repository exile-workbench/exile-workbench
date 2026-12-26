// S12b R26: a trade2 row's item as the advanced item text of the same item (Adapter): listingTextOf. Which class is priced is
// buildInput's question alone, so a class is written here by a rule, never looked up in a list of the priced ones.
import type { Result } from '@exile-workbench/contracts';
import { enchantLines, explicitLines, implicitLines, runeLines, shown } from './listing-mods.ts';
import type { Trade2ListingRow } from './trade2-item.ts';

type Item = Trade2ListingRow['item'];
type Property = NonNullable<Item['properties']>[number];
type Value = Property['values'][number];

const SECTION_BREAK = '\n--------\n';
// The class property GGG sends first (`type` 109) names the item class in the singular.
const CLASS_PROPERTY = 109;
// A property whose name holds its values: `Lasts {0} Seconds`.
const NAMED_VALUES = 3;
// The item text's classes that are not the class property's word with an `s`.
const PLURALS = [
  ['Boots', 'Boots'],
  ['Focus', 'Foci'],
  ['Gloves', 'Gloves'],
  ['Quarterstaff', 'Quarterstaves'],
  ['Staff', 'Staves'],
  ['Tablet', 'Tablet'],
  ['Tower Shield', 'Shields'],
] as const;
// The classes GGG sends without a class property, by the item's name.
const CLASS_OF_NAME = [
  [/^Waystone /u, 'Waystones'],
  [/^Expedition Logbook$/u, 'Expedition Logbooks'],
  [/^Test of |^Djinn Barya$|^Inscribed Ultimatum$/u, 'Trial Coins'],
  [/\bRune\b|\bSoul Core\b|^Legacy of | Idol$/u, 'Socketable'],
] as const;
// A value's display colour as the item text marks it, the colours the recorded copies carry. No search reads the mark.
// yagni: chaos damage is written unmarked; add it with a recorded copy showing it.
const VALUE_MARKS = [
  [1, ' (augmented)'],
  [4, ' (fire)'],
  [5, ' (cold)'],
  [6, ' (lightning)'],
] as const;
// The states the item text names in a section of their own.
const STATES = [
  ['unmodifiable', 'Unmodifiable'],
  ['corrupted', 'Corrupted'],
  ['duplicated', 'Mirrored'],
  ['fractured', 'Fractured Item'],
  ['sanctified', 'Sanctified'],
  ['isRelic', 'Foil Unique'],
] as const;

const lookup = <K, V>(table: readonly (readonly [K, V])[], key: K): V | undefined =>
  table.find(([k]) => k === key)?.[1];

/** The class property's word in the item text's plural; GGG's `Flask` is a life or a mana flask by its base. */
const pluralOf = (item: Item, singular: string): string => {
  if (singular === 'Flask') {
    return item.baseType.includes('Mana') ? 'Mana Flasks' : 'Life Flasks';
  }
  return lookup<string, string>(PLURALS, singular) ?? `${singular}s`;
};

/** The last word of an unbracketed class (`Vaal Gloves`); `Body Armour` is the one of two. */
const lastWordOf = (name: string): string =>
  name.endsWith('Body Armour') ? 'Body Armour' : (name.split(' ').at(-1) ?? name);

/** The class of an item GGG's row names none for, by its name. */
export const classOfName = (name: string): string | undefined =>
  CLASS_OF_NAME.find(([pattern]) => pattern.test(name))?.[1];

/** The item text's class from the class property's last bracketed word (`Ezomyte [Wand]`), or its last word. */
const itemClassOf = (item: Item): Result<string, string> => {
  const name = item.properties?.find((p) => p.type === CLASS_PROPERTY)?.name;
  if (name === undefined) {
    const known = classOfName(item.baseType);
    return known === undefined
      ? { ok: false, error: `the trade site names no item class for ${item.baseType}` }
      : { ok: true, value: known };
  }
  const singular = name.endsWith(']') ? shown(name.slice(name.lastIndexOf('['))) : lastWordOf(name);
  return { ok: true, value: pluralOf(item, singular) };
};

const valueOf = ([value, colour]: Value): string =>
  `${value}${lookup<number, string>(VALUE_MARKS, colour) ?? ''}`;

const valuesOf = (p: Property): string => p.values.map(valueOf).join(', ');

export const propertyLine = (p: Property): string =>
  p.displayMode === NAMED_VALUES
    ? p.values.reduce(
        (line, value, i) => line.replace(`{${String(i)}}`, valueOf(value)),
        shown(p.name),
      )
    : `${shown(p.name)}: ${valuesOf(p)}`;

/** The properties, then a charm's effects. */
const propertyLines = (item: Item): string[] => [
  ...(item.properties ?? [])
    .filter((p) => p.type !== CLASS_PROPERTY && p.values.length > 0)
    .map(propertyLine),
  ...(item.utilityMods ?? []).map(shown),
];

const requirementLine = (requirements: Item['requirements']): string[] => {
  const parts = (requirements ?? []).map((p) =>
    p.name === 'Level' ? `Level ${valuesOf(p)}` : `${valuesOf(p)} ${shown(p.name)}`,
  );
  return parts.length === 0 ? [] : [`Requires: ${parts.join(', ')}`];
};

/** `S` is a rune socket. yagni: a two-hand sword's jewel socket is left out, its letter is in no recorded copy. */
const socketLine = (item: Item): string[] => {
  const runes = (item.sockets ?? []).filter((socket) => socket.type !== 'jewel');
  return runes.length === 0 ? [] : [`Sockets: ${runes.map(() => 'S ').join('')}`];
};

/** An unidentified item has no name yet. */
const nameLines = (item: Item): string[] =>
  (item.rarity === 'Rare' || item.rarity === 'Unique') && item.name !== ''
    ? [item.name, item.typeLine]
    : [item.typeLine];

const unidentifiedLine = ({ unidentifiedTier: tier }: Item): string =>
  tier === undefined ? 'Unidentified' : `Unidentified (Tier ${String(tier)})`;

const stateSections = (item: Item): string[][] => [
  ...(item.identified ? [] : [[unidentifiedLine(item)]]),
  ...STATES.flatMap(([state, line]) => (item[state] === true ? [[line]] : [])),
];

/** The item text of its sections, an empty one left out. */
export const textOfSections = (sections: readonly (readonly string[])[]): string => {
  const written = sections.filter((section) => section.length > 0);
  return `${written.map((s) => s.join('\n')).join(SECTION_BREAK)}\n`;
};

/** The row as the advanced item text of the same item, or why it cannot be written. */
export const listingTextOf = (item: Item): Result<string, string> => {
  const itemClass = itemClassOf(item);
  if (!itemClass.ok) {
    return itemClass;
  }
  const implicits = implicitLines(item);
  if (!implicits.ok) {
    return implicits;
  }
  const explicits = explicitLines(item);
  if (!explicits.ok) {
    return explicits;
  }
  const sections: readonly (readonly string[])[] = [
    [`Item Class: ${itemClass.value}`, `Rarity: ${item.rarity}`, ...nameLines(item)],
    propertyLines(item),
    requirementLine(item.requirements),
    socketLine(item),
    [`Item Level: ${String(item.ilvl)}`],
    enchantLines(item),
    runeLines(item),
    (item.grantedSkills ?? []).map((s) => `${s.name}: ${s.values.map(([v]) => v).join(', ')}`),
    implicits.value,
    explicits.value,
    item.descrText === undefined ? [] : [item.descrText],
    (item.flavourText ?? []).map((l) => l.replace(/\r$/, '')),
    ...stateSections(item),
    item.note === undefined ? [] : [`Note: ${item.note}`],
  ];
  return { ok: true, value: textOfSections(sections) };
};
