// The keeper of the loaded build (S48 R29, R30, D-S48-15): the last `load` of one of the user's characters per game, held in memory and in the daemon's meta store over a restart.
import type { Game } from '@exile-workbench/contracts';
import type { LoadedBuild } from '@exile-workbench/contracts/pob';
import { z } from 'zod';
import { createKept, type KeptMeta } from '../../kept-in-meta.ts';

type LoadedBuilds = {
  /** A copy for each caller. Null when none was loaded or, told once a game, the stored one cannot be read. */
  readonly of: (game: Game) => LoadedBuild | null;
  /**
   * Called as a load has its build, the answered function with each state of it: an older load's never stands over a
   * newer one's. A write that fails is logged and the build holds in this run.
   */
  readonly loading: (game: Game) => (build: LoadedBuild) => void;
};

type Deps = {
  readonly meta: KeptMeta;
  readonly warn: (
    fields: { readonly game: Game; readonly reason: string },
    line: 'pob.loaded-build-not-kept' | 'pob.loaded-build-unread',
  ) => void;
};

const text = z.string().min(1).max(100);

export const StoredBuildSchema: z.ZodType<LoadedBuild> = z.object({
  class: text,
  mainSkill: text.nullable(),
  level: z.int().min(1).max(100),
  league: text.exactOptional(),
  loadedAtMs: z.int().min(0),
});

type Held = { readonly build: LoadedBuild; readonly load: number };

export const createLoadedBuilds = ({ meta, warn }: Deps): LoadedBuilds => {
  const held = new Map<Game, Held>();
  // Loads are ordered by this count, never by `loadedAtMs`: the wall clock can be set back between two.
  let loads = 0;
  const keptOf = (game: Game) =>
    createKept({
      ...{ meta, key: `loaded_build:${game}`, schema: StoredBuildSchema, what: 'a loaded build' },
      unread: (reason) => {
        warn({ game, reason }, 'pob.loaded-build-unread');
      },
      notKept: (reason) => {
        warn({ game, reason }, 'pob.loaded-build-not-kept');
      },
    });
  const kept = { poe1: keptOf('poe1'), poe2: keptOf('poe2') } as const;
  const stored = (game: Game): LoadedBuild | null => {
    const read = kept[game].read();
    return read.ok ? read.value : null;
  };
  return {
    of: (game) => {
      const found = held.get(game);
      return found === undefined ? stored(game) : { ...found.build };
    },
    loading: (game) => {
      loads += 1;
      const load = loads;
      return (build) => {
        // The proposal of a load comes seconds after its import: a newer load can stand by then.
        if ((held.get(game)?.load ?? 0) > load) {
          return;
        }
        held.set(game, { build, load });
        kept[game].write(build);
      };
    },
  };
};
