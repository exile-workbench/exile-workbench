// PoE2's Runeshape Combinations panel by what it writes itself: its title, where its rows stand under it, whether they are all read, and the rows whose text names no single item: titleOf, titledPlace, isWholeUnder, namesNoItem, isUncounted. Lengths are measured at 1440 lines of height (27.12.2026).
import type { VisionBox } from '@exile-workbench/contracts/vision';
import { foldName, type NameEntry } from './name-index.ts';
import { centreY, rightOf, type ScreenLine } from './screen-lines.ts';
import { ratio } from './similarity.ts';

/** Where a panel's rows stand: by their right edge and their middle. */
export type Place = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};

type Px = (measured: number) => number;

/** The title `Runeshape Combinations` as names are compared, and its first word: the second one is read worse. */
const TITLE = 'runeshapecombinations';
const FIRST_WORD = 'runeshape';
/**
 * Measured over the game's own texts (27.12.2026): the nearest other text, `Recombination`, scores 76.5. Of the first
 * word the worst reading scores 75, `Runes` 71.4; `Reshape` (87.5) no limit tells from it, so the rows must bear a title out.
 */
const MIN_TITLE = 78;
const MIN_FIRST_WORD = 73;
const TITLE_TO_EDGE = 440;
/** How far a row's right edge may lie from its place: a rune's stroke or a speck read as a letter is that wide. */
const EDGE = 14;
const TITLE_TO_FIRST = 40;
const TITLE_TO_LAST = 740;
/** From one row's middle to the next: 57 to 113 with rows of one and of two lines, 119 at least with a row between nobody read. */
const MOST_APART = 116;
/** With a last row this low the panel is full, and there may be more below. */
const FULL = 657;

/** The line that is the panel's title, however badly it was read; undefined when the panel is not open. */
export const titleOf = (lines: readonly ScreenLine[]): ScreenLine | undefined =>
  lines.find(({ text }) => {
    // A speck of the paper may be a word of its own before the title.
    const first = text.split(' ').find((word) => /\p{L}/u.test(word)) ?? '';
    return (
      ratio(foldName(text), TITLE) >= MIN_TITLE ||
      ratio(foldName(first), FIRST_WORD) >= MIN_FIRST_WORD
    );
  });

export const titledPlace = (title: ScreenLine, px: Px): Place => {
  const edge = title.x + px(TITLE_TO_EDGE);
  return {
    left: edge - px(EDGE),
    right: edge + px(EDGE),
    top: centreY(title) + px(TITLE_TO_FIRST),
    bottom: centreY(title) + px(TITLE_TO_LAST),
  };
};

export const isIn = (place: Place, line: VisionBox): boolean =>
  rightOf(line) >= place.left &&
  rightOf(line) <= place.right &&
  centreY(line) >= place.top &&
  centreY(line) <= place.bottom;

/** Every row from the title down was read, `rows` top down, and the panel has room below them. */
export const isWholeUnder = (title: ScreenLine, rows: readonly VisionBox[], px: Px): boolean => {
  const ys = [title, ...rows].map(centreY);
  const [first = 0] = ys;
  return (
    ys.slice(1).every((y, i) => y - (ys[i] ?? y) <= px(MOST_APART)) &&
    (ys.at(-1) ?? first) - first < px(FULL)
  );
};

const UNIQUE_KINDS = [
  ...['Amulet', 'Belt', 'Body Armour', 'Boots', 'Bow', 'Crossbow', 'Focus', 'Gloves', 'Helmet'],
  ...['Jewellery', 'One Hand Mace', 'Quarterstaff', 'Quiver', 'Ring', 'Sceptre', 'Shield'],
  ...['Spear', 'Staff', 'Sword', 'Talisman', 'Two Hand Mace', 'Wand'],
] as const;
/** The texts of the game's own table (`Expedition2Recipes`, `Description`) that name no single item. */
const NO_ITEM = [
  'Rare Unique Item',
  'Very Rare Unique Item',
  'Random Currency',
  'Verisium Pile',
] as const;
/** The nearest item names (`Pious Quarterstaff`, `Verisium`) score 80, `5x Random Currency` 93. */
const MIN_NO_ITEM = 88;

export const namesNoItem = (text: string): boolean => {
  const key = foldName(text);
  return [...NO_ITEM, ...UNIQUE_KINDS.map((kind) => `Unique ${kind}`)].some(
    (known) => ratio(key, foldName(known)) >= MIN_NO_ITEM,
  );
};

/** The items the same table writes with no count: it gives one of them. */
const UNCOUNTED: readonly string[] = [
  'Uncut Skill Gem',
  'Uncut Spirit Gem',
  'Uncut Support Gem',
] as const;
export const isUncounted = (names: NameEntry['names']): boolean =>
  names.some(({ name }) => UNCOUNTED.includes(name));
