// The list of a game's characters (S48 R35, D-S48-19, D-S48-21) out of the two sources: the user's loaded ones, and those the client log showed.
import type { GameCharacter, LoadedCharacter } from '@exile-workbench/contracts/pob';
import type { SeenCharacter } from './seen.ts';

/** The classes a character is made with, in both games. The log names an ascendancy alone once there is one. */
const BASE_CLASSES = [
  ...['Druid', 'Duelist', 'Huntress', 'Marauder', 'Mercenary', 'Monk', 'Ranger'],
  ...['Scion', 'Shadow', 'Sorceress', 'Templar', 'Warrior', 'Witch'],
] as const satisfies readonly string[];

const isOfClass = (
  { class: now, first }: SeenCharacter,
  { baseClass, build }: LoadedCharacter,
): boolean =>
  [first.class, now].some((name) => name === baseClass || name === build.class) ||
  // The log began after it ascended, and whose ascendancy that is, is not known here.
  (build.class === baseClass && !BASE_CLASSES.some((name) => name === first.class));

/**
 * Whether a loaded build is of the character the log shows and not of an earlier one of its name. The clock can have been
 * set back between the two, so no time is trusted alone: class and level must fit as well (D-S48-21).
 */
const isOf = (seen: SeenCharacter, loaded: LoadedCharacter): boolean => {
  const { first, level, levelAtMs = seen.seenAtMs } = seen;
  const { build } = loaded;
  const outgrown = build.loadedAtMs < first.atMs && build.level > first.level;
  // A level never falls: a lower one told after the load is another character's.
  const fell = build.loadedAtMs < levelAtMs && build.level > level;
  return isOfClass(seen, loaded) && !outgrown && !fell;
};

const fromLoad = ({ name, code, build }: LoadedCharacter): GameCharacter => {
  const { class: ofClass, level, league, mainSkill, loadedAtMs } = build;
  return {
    ...{ name, class: ofClass, level, lastSeenAtMs: loadedAtMs },
    ...(league === undefined ? {} : { league }),
    build: { code, mainSkill, loadedAtMs },
  };
};

const fromLog = ({ name, class: ofClass, level, ...rest }: SeenCharacter): GameCharacter => ({
  ...{ name, class: ofClass, level, lastSeenAtMs: rest.seenAtMs },
  ...(rest.league === undefined ? {} : { league: rest.league }),
  build: null,
});

/** The higher level is the later one, whatever the clock said. Equal ones are told apart by their time. */
const laterOf = (a: GameCharacter, b: GameCharacter): GameCharacter => {
  const ahead = a.level === b.level ? a.lastSeenAtMs - b.lastSeenAtMs : a.level - b.level;
  return ahead >= 0 ? a : b;
};

const ofBoth = (loaded: GameCharacter, seen: GameCharacter): GameCharacter => ({
  ...seen,
  ...loaded,
  class: laterOf(loaded, seen).class,
  level: Math.max(loaded.level, seen.level),
  lastSeenAtMs: Math.max(loaded.lastSeenAtMs, seen.lastSeenAtMs),
});

/** Of two characters that had one name the later one stands, whole. */
const joined = (character: SeenCharacter, load: LoadedCharacter): GameCharacter => {
  const [loaded, shown] = [fromLoad(load), fromLog(character)];
  if (isOf(character, load)) {
    return ofBoth(loaded, shown);
  }
  return shown.lastSeenAtMs > loaded.lastSeenAtMs ? shown : loaded;
};

/** One entry a name, the last seen first. */
export const charactersOf = (
  loaded: readonly LoadedCharacter[],
  seen: readonly SeenCharacter[],
): readonly GameCharacter[] => {
  const own = new Map(loaded.map((character) => [character.name, character]));
  const listed = new Map(loaded.map((character) => [character.name, fromLoad(character)]));
  for (const character of seen) {
    const load = own.get(character.name);
    listed.set(character.name, load === undefined ? fromLog(character) : joined(character, load));
  }
  return [...listed.values()].toSorted((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
};
