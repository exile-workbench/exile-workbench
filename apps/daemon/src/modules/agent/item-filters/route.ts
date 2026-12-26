// S34 R24: POST /v1/agent/item/filters. A mod's filters are the price pipeline's own: the game's `GameData.buildInput`
// over the door's item copy, then the game's body builder over its rung-0 stats, the body a price check would send.
import {
  AgentItemFiltersAnswerSchema,
  AgentItemFiltersRequestSchema,
  LeagueIdSchema,
  type AgentItemFiltersRequest,
  type Game,
  type Result,
} from '@exile-workbench/contracts';
import type { BuildRequest, GameData } from '@exile-workbench/game-data';
import { buildQuery } from '@exile-workbench/pricing';
import { readAgentItemFilters, type AgentItemFiltersDeps } from '@exile-workbench/trade';
import { serveBodyDoor, type AgentRouteParts, type Scoped } from '../plugin.ts';

/** The pipeline's search of one copy, as the door takes it. */
type AgentItemSearch = NonNullable<AgentItemFiltersDeps['poe2']>;

/** The trade options of a copy the door builds: no search is sent, so neither the league nor these reach a filter. */
const TRADE = { collapse: 'api', currency: null, listed: null } as const;

type SearchRead = ReturnType<AgentItemSearch>;

/**
 * The preset rows the search leaves out, read for the agent's map only. Rows that do not read refuse the copy
 * as the price pipeline refuses a preset it cannot read (`not-ported`), never an answer short of its hidden stats.
 */
const presetOf = (
  gameData: GameData,
  req: BuildRequest,
): Result<NonNullable<Extract<SearchRead, { ok: true }>['value']['preset']>, string> => {
  const read = gameData.presetRows?.(req) ?? { ok: true, value: [] };
  return read.ok
    ? {
        ok: true,
        value: read.value.map((row) => ({ ...row.stat, hidden: row.hidden, value: row.value })),
      }
    : read;
};

const searchOf =
  (gameData: GameData): AgentItemSearch =>
  (itemText) => {
    const league = LeagueIdSchema.parse('Standard');
    const req = { itemText, unidUnique: null, league, trade: TRADE };
    const built = gameData.buildInput(req);
    if (!built.ok) {
      return { ok: false, error: built.error };
    }
    if (built.value.kind !== 'input') {
      const error = `the base names several uniques: ${built.value.names.join(', ')}`;
      return { ok: false, error: { reason: 'unique-candidates', error } };
    }
    const { input } = built.value;
    // The game's own body builder: PoE1 APT's (`poe1.request`, as a PoE1 price run), PoE2 `buildQuery`.
    const query = (gameData.poe1?.request ?? buildQuery)(input, input.stats);
    if (!query.ok) {
      return { ok: false, error: { reason: query.error.kind, error: query.error.error } };
    }
    const preset = presetOf(gameData, req);
    return preset.ok
      ? {
          ok: true,
          value: {
            stats: query.value.body.query.stats ?? [],
            rows: input.stats,
            preset: preset.value,
          },
        }
      : { ok: false, error: { reason: 'not-ported', error: preset.error } };
  };

const itemDepsOf = ({ gameDataOf }: AgentRouteParts): AgentItemFiltersDeps => {
  const of = (game: Game): AgentItemSearch | undefined => {
    const gameData = gameDataOf(game);
    return gameData.ok ? searchOf(gameData.value) : undefined;
  };
  const poe1 = of('poe1');
  const poe2 = of('poe2');
  return { ...(poe1 === undefined ? {} : { poe1 }), ...(poe2 === undefined ? {} : { poe2 }) };
};

/** The item filters door over the module's parts. */
export const itemFiltersDoorOf = (parts: AgentRouteParts) =>
  ({
    url: '/agent/item/filters',
    door: 'item-filters',
    schema: AgentItemFiltersRequestSchema,
    answer: AgentItemFiltersAnswerSchema,
    // The game data is no module: the door answers not-served for the game whose data did not load.
    peer: null,
    run: async (request: AgentItemFiltersRequest, signal: AbortSignal) =>
      readAgentItemFilters(itemDepsOf(parts), request, signal),
  }) as const;

export const registerItemFiltersRoute = (
  scoped: Scoped,
  door: ReturnType<typeof itemFiltersDoorOf>,
): void => {
  serveBodyDoor(scoped, door);
};
