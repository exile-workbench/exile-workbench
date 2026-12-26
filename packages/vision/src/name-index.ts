// The name index of one game (S39 R9, R10): every item name folded to letters and digits, the nearest name of a read text and how far it leads the next different one: foldName, createNameIndex, isAccepted.
import type { GemKind, ItemName } from '@exile-workbench/game-data';
import { ratio } from './similarity.ts';
import { foldText, isSameWords } from './words.ts';

/** R9: below this a name is never accepted. At 80 a name missing from the data was answered with a neighbour's (the probe). */
export const MIN_SCORE = 85;
const MIN_LEAD = 6;
/** From this score the read text is the name itself, however near its neighbours are. */
const SAME_SCORE = 99;
/** A shorter text says nothing. */
const MIN_LETTERS = 3;

/** No name at or under it can be the answer or take its lead away. */
const FLOOR = MIN_SCORE - MIN_LEAD;
/** Letters and digits: the digits of base 36. */
const LETTERS = 36;

/** A text as it is compared: `foldText`'s letters and digits alone. */
export const foldName = (text: string): string => foldText(text).replace(/[^a-z0-9]/g, '');

export type NameEntry = {
  readonly key: string;
  /** The records of this spelling: one, or several kinds that share the name (a gem and a unique). */
  readonly names: readonly ItemName[];
  /** A unique's own bases, folded, with the name each has in the data; empty for anything else. */
  readonly bases: ReadonlyMap<string, string>;
};

export type NameMatch = {
  readonly entry: NameEntry;
  readonly score: number;
  /** The score's distance to the next different name, at most to FLOOR. */
  readonly lead: number;
  /** Each word of the text has its counterpart in the name and the other way round. */
  readonly sameWords: boolean;
};

type Lookup = {
  /** The nearest name of the text, the first of the table on a tie; null when none scores MIN_SCORE. */
  readonly best: (text: string) => NameMatch | null;
};

export type NameIndex = Lookup & {
  /** The gems of one kind alone, for a text that says it names one. */
  readonly gems: Readonly<Record<GemKind, Lookup>>;
};

/** R9's rule: the name itself, or one near it alone and the same word for word. */
export const isAccepted = ({ score, lead, sameWords }: NameMatch): boolean =>
  score >= SAME_SCORE || (score >= MIN_SCORE && lead >= MIN_LEAD && sameWords);

type Indexed = { readonly entry: NameEntry; readonly letters: Uint8Array };

const lettersOf = (key: string): Uint8Array => {
  const counts = new Uint8Array(LETTERS);
  for (let i = 0; i < key.length; i += 1) {
    const at = Number.parseInt(key.charAt(i), LETTERS);
    counts[at] = (counts[at] ?? 0) + 1;
  }
  return counts;
};

/** The highest `ratio` two texts can have, from their letter counts alone: most names are ruled out by it. */
const ceilingOf = (a: Uint8Array, b: Uint8Array, letters: number): number => {
  let shared = 0;
  for (let i = 0; i < LETTERS; i += 1) {
    shared += Math.min(a[i] ?? 0, b[i] ?? 0);
  }
  return (200 * shared) / letters;
};

const basesOf = (names: readonly ItemName[]): ReadonlyMap<string, string> =>
  new Map(names.flatMap((name) => name.bases).map((base) => [foldName(base), base]));

/** One entry per spelling, with what the lookup needs of it. */
export const indexedNames = (names: readonly ItemName[]): readonly Indexed[] =>
  [...Map.groupBy(names, (name) => foldName(name.name))]
    .filter(([key]) => key.length >= MIN_LETTERS)
    .map(([key, same]) => ({
      entry: { key, names: same, bases: basesOf(same) },
      letters: lettersOf(key),
    }));

export const indexOver = (entries: readonly Indexed[]): Lookup => ({
  best: (text) => {
    const key = foldName(text);
    if (key.length < MIN_LETTERS) {
      return null;
    }
    const letters = lettersOf(key);
    let found: { readonly entry: NameEntry; readonly score: number } | null = null;
    let next = FLOOR;
    for (const { entry, letters: own } of entries) {
      const both = key.length + entry.key.length;
      // A name that cannot pass the second best changes neither the best nor its lead.
      if (
        (200 * Math.min(key.length, entry.key.length)) / both <= next ||
        ceilingOf(letters, own, both) <= next
      ) {
        continue;
      }
      const score = ratio(key, entry.key);
      if (score > (found?.score ?? FLOOR)) {
        next = found?.score ?? FLOOR;
        found = { entry, score };
      } else {
        next = Math.max(next, score);
      }
    }
    if (found === null || found.score < MIN_SCORE) {
      return null;
    }
    const sameWords = found.entry.names.some(({ name }) => isSameWords(text, name));
    return { ...found, lead: found.score - next, sameWords };
  },
});

/** The names of the gems of one kind, each as a gem of that kind alone. */
export const gemNames = (names: readonly ItemName[], kind: GemKind): readonly ItemName[] =>
  names.flatMap((name) => (name.gem?.includes(kind) === true ? [{ ...name, gem: [kind] }] : []));

export const createNameIndex = (names: readonly ItemName[]): NameIndex => ({
  ...indexOver(indexedNames(names)),
  gems: {
    skill: indexOver(indexedNames(gemNames(names, 'skill'))),
    support: indexOver(indexedNames(gemNames(names, 'support'))),
  },
});
