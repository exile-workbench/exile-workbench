// `ctx.build`, `ctx.characters` and `ctx.uniquePrices` of the plugin context (S48 R29, R35, R45): nothing where every other member would throw, the switch-off included, as a plugin asks for them in its ticks and routes.
import { GameSchema, type Game } from '@exile-workbench/contracts';
import type { PluginBuild, PluginCharacter, PluginUniquePrices } from '@exile-workbench/plugin-api';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { At, Guard } from './plugin-context-guard.ts';

type ReadParts = {
  readonly build: (game: Game) => PluginBuild | null;
  readonly characters: (game: Game) => readonly PluginCharacter[];
  readonly uniquePrices: (game: Game, names: readonly string[]) => PluginUniquePrices;
  readonly logger: Pick<FastifyBaseLogger, 'warn'>;
};

type Quiet<T, A extends unknown[]> = {
  readonly read: (game: Game, ...rest: A) => T;
  /** What stands for an answer that cannot be given. */
  readonly nothing: () => T;
  readonly failed: (error: unknown) => void;
};

const quiet =
  <T, A extends unknown[] = []>({ read, nothing, failed }: Quiet<T, A>, guard: Guard) =>
  (game: Game, ...rest: A): T => {
    if (!guard.state.on) {
      guard.refuse();
      return nothing();
    }
    // A plugin is plain JS: its game is checked like every input.
    const asked = GameSchema.safeParse(game);
    let found = nothing();
    try {
      found = asked.success ? read(asked.data, ...rest) : found;
    } catch (error) {
      failed(error);
    }
    return found;
  };

const NamesSchema = z.array(z.string());

export const gameReadsOf = (
  { build, characters, uniquePrices, logger }: ReadParts,
  guard: Guard,
  at: At,
) => ({
  build: quiet<PluginBuild | null>(
    {
      read: build,
      nothing: () => null,
      failed: (error) => {
        logger.warn({ ...at, err: error }, 'plugin.build-unread');
      },
    },
    guard,
  ),
  characters: quiet<readonly PluginCharacter[]>(
    {
      read: characters,
      nothing: () => [],
      failed: (error) => {
        logger.warn({ ...at, err: error }, 'plugin.characters-unread');
      },
    },
    guard,
  ),
  uniquePrices: quiet<PluginUniquePrices, [names: readonly string[]]>(
    {
      read: (game, names) => {
        const asked = NamesSchema.safeParse(names);
        if (!asked.success) {
          throw new Error('the names are no list of texts');
        }
        return uniquePrices(game, asked.data);
      },
      nothing: () => ({ state: 'unreadable', league: null }),
      failed: (error) => {
        logger.warn({ ...at, err: error }, 'plugin.unique-prices-unread');
      },
    },
    guard,
  ),
});
