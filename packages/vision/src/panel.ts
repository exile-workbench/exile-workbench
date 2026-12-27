// PoE2's Runeshape Combinations panel by what it writes itself: its title, where its rows stand under it, how many of them nobody read, and the rows whose text names no single item: panelLines, titleOf, titledPlace, unreadBands, isOn, missingUnder, isFull, namesNoItem, isUncounted. Lengths are measured at 1440 lines of height (27.12.2026).
import type { VisionBand, VisionBox, VisionOcrLine } from '@exile-workbench/contracts/vision';
import { foldName, type NameEntry } from './name-index.ts';
import { centreY, pxOf, rightOf, screenLines, type ScreenLine } from './screen-lines.ts';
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

/** The line up to `edge`, without the specks of the paper read behind its last word: `Unique Bow ,`. */
const endedAt = (line: VisionOcrLine, edge: number): VisionOcrLine => {
  const words = line.words.filter(({ x }) => x < edge);
  const last = words.findLastIndex(({ text }) => /[\p{L}\p{N}]/u.test(text));
  return last === -1 ? line : { ...line, words: words.slice(0, last + 1) };
};

/**
 * The lines of the enlarged panel, each ended where the rows' text ends: a row is known by that edge, and what the
 * reader takes for a letter behind it is a stroke of the panel's frame (`3x Greater Chaos Orb f."`, 27.12.2026).
 */
export const panelLines = (
  lines: readonly VisionOcrLine[],
  height: number,
): readonly ScreenLine[] => {
  const title = titleOf(screenLines(lines));
  const edge = title === undefined ? Infinity : title.x + pxOf(height)(TITLE_TO_EDGE);
  return screenLines(lines.map((line) => endedAt(line, edge)));
};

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

export const isOn = ({ y, h }: VisionBand, line: VisionBox): boolean =>
  centreY(line) >= y && centreY(line) <= y + h;

/** The rows' parchment in `place` with none of `rows` on it. */
export const unreadBands = (
  { top, bottom }: Pick<Place, 'top' | 'bottom'>,
  rows: readonly VisionBox[],
  bands: readonly VisionBand[],
): readonly VisionBand[] =>
  bands.filter((band) => {
    const middle = band.y + band.h / 2;
    return middle >= top && middle <= bottom && !rows.some((row) => isOn(band, row));
  });

/**
 * How many rows from the title down nobody read, `rows` top down: by their parchment, at least one in each gap. With a
 * row read where no parchment is seen the parchment is not told right in this picture, and the gaps alone count.
 */
export const missingUnder = (
  title: ScreenLine,
  rows: readonly VisionBox[],
  { bands, px }: { readonly bands: readonly VisionBand[]; readonly px: Px },
): number => {
  const ys = [title, ...rows].map(centreY);
  const gaps = ys.slice(1).filter((y, i) => y - (ys[i] ?? y) > px(MOST_APART)).length;
  const isSeen = rows.every((row) => bands.some((band) => isOn(band, row)));
  return Math.max(gaps, isSeen ? unreadBands(titledPlace(title, px), rows, bands).length : 0);
};

export const isFull = (title: ScreenLine, last: VisionBox | undefined, px: Px): boolean =>
  last !== undefined && centreY(last) - centreY(title) >= px(FULL);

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
