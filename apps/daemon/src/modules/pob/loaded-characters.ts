// The keeper of the loaded characters (S48 R36): the last build of each of the user's characters a `load` read, per game, in memory and in the daemon's meta store over a restart.
import type { Game } from '@exile-workbench/contracts';
import type { LoadedCharacter } from '@exile-workbench/contracts/pob';
import { z } from 'zod';
import { createKept, type KeptMeta } from '../../kept-in-meta.ts';
import { StoredBuildSchema } from './loaded-build.ts';

type LoadedCharacters = {
  /** The last loaded at the end. */
  readonly of: (game: Game) => readonly LoadedCharacter[];
  /** As `LoadedBuilds.loading`: the answered function takes each state of one load. */
  readonly loading: (game: Game) => (character: LoadedCharacter) => void;
};

type Deps = {
  readonly meta: KeptMeta;
  readonly warn: (
    fields: { readonly game: Game; readonly reason: string },
    line: 'pob.loaded-characters-not-kept' | 'pob.loaded-characters-unread',
  ) => void;
};

/** R36: how many are kept a game. */
export const MAX_LOADED = 40;
/** R36: how long one code may be, and how long all of a game's together: both are one value of the store. */
export const MAX_CODE = 262_144;
export const MAX_CODES = 2_097_152;

const StoredSchema: z.ZodType<readonly LoadedCharacter[]> = z.array(
  z.object({
    name: z.string().min(1).max(100),
    code: z.string().min(1).max(MAX_CODE),
    baseClass: z.string().min(1).max(100),
    build: StoredBuildSchema,
  }),
);

/** Null stands for a code over the bound: what was held of the name is of an older load, and goes. */
type Held = { readonly character: LoadedCharacter | null; readonly load: number };

/** The last ones that fit the bounds together, an export code being ASCII. */
const lastOf = (characters: readonly LoadedCharacter[]): readonly LoadedCharacter[] => {
  let left = MAX_CODES;
  const firstOver = characters.findLastIndex(({ code }) => {
    left -= code.length;
    return left < 0;
  });
  return characters.slice(firstOver + 1).slice(-MAX_LOADED);
};

const keeperOf = (game: Game, { meta, warn }: Deps) => {
  const kept = createKept({
    ...{ meta, key: `loaded_characters:${game}`, schema: StoredSchema },
    what: 'a list of loaded characters',
    unread: (reason) => {
      warn({ game, reason }, 'pob.loaded-characters-unread');
    },
    notKept: (reason) => {
      warn({ game, reason }, 'pob.loaded-characters-not-kept');
    },
  });
  /** Of this run, the last loaded at the end. */
  const loaded = new Map<string, Held>();
  let earlier: readonly LoadedCharacter[] | null = null;
  // Null while the store cannot be read: it is asked again at the next call.
  const ofEarlierRuns = (): readonly LoadedCharacter[] | null => {
    if (earlier === null) {
      const read = kept.read();
      earlier = read.ok ? (read.value ?? []) : null;
    }
    return earlier;
  };
  const all = (): readonly LoadedCharacter[] =>
    lastOf([
      ...(ofEarlierRuns() ?? []).filter(({ name }) => !loaded.has(name)),
      ...[...loaded.values()].flatMap(({ character }) => (character === null ? [] : [character])),
    ]);
  return {
    all,
    put: (character: LoadedCharacter, load: number): void => {
      // The proposal of a load comes seconds after its import: a newer load of the name can stand by then.
      if ((loaded.get(character.name)?.load ?? 0) > load) {
        return;
      }
      const { length } = character.code;
      if (length > MAX_CODE) {
        const reason = `a code of ${String(length)} characters`;
        warn({ game, reason }, 'pob.loaded-characters-not-kept');
      }
      loaded.delete(character.name);
      loaded.set(character.name, { character: length > MAX_CODE ? null : character, load });
      // What the store holds and cannot show now would be lost under this run's alone.
      if (ofEarlierRuns() !== null) {
        kept.write(all());
      }
    },
  };
};

export const createLoadedCharacters = (deps: Deps): LoadedCharacters => {
  const games = { poe1: keeperOf('poe1', deps), poe2: keeperOf('poe2', deps) } as const;
  let loads = 0;
  return {
    of: (game) => games[game].all(),
    loading: (game) => {
      loads += 1;
      const load = loads;
      return (character) => {
        games[game].put(character, load);
      };
    },
  };
};
