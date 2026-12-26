// Request paths per game (S22 R1): poe2 = the trade2 paths of `paths.ts`, poe1 = /api/trade/ through the same canonical check (Strategy per game).
import type { Game, Result } from '@exile-workbench/contracts';
import {
  canonical,
  exchangePath,
  fetchPath,
  fetchPathUnder,
  historyPath,
  leaguesPath,
  searchPath,
} from './paths.ts';
import type { Refused } from './types.ts';

/** The requests of one game's trade client (S22 R1, S28 R1). */
export type GamePaths = {
  readonly search: (league: string) => Result<string, Refused>;
  readonly fetch: (ids: readonly string[], queryId: string) => Result<string, Refused>;
  readonly exchange: (league: string) => Result<string, Refused>;
  readonly leagues: () => string;
  readonly history: (league: string) => Result<string, Refused>;
};

/**
 * PoE1's paths (`wiki: endpoints.md:16`, `:29`, `:77`; `apt: Leagues.ts:53`; `old: TradeEgressClient.cs:821-823`):
 * no realm segment in the search path, English `pc` only for the leagues list.
 */
const POE1_SEARCH = '/api/trade/search/';
const POE1_FETCH = '/api/trade/fetch/';
const POE1_EXCHANGE = '/api/trade/exchange/';
const POE1_LEAGUES = '/api/leagues?type=main&realm=pc';
// S28 R1 (`old: TradeEgressClient.cs:384-389`).
const POE1_HISTORY = '/api/trade/history/';

const POE1: GamePaths = {
  search: (league) => canonical(POE1_SEARCH + encodeURIComponent(league), ''),
  fetch: fetchPathUnder(POE1_FETCH),
  exchange: (league) => canonical(POE1_EXCHANGE + encodeURIComponent(league), ''),
  leagues: () => POE1_LEAGUES,
  history: (league) => canonical(POE1_HISTORY + encodeURIComponent(league), ''),
} as const;

const POE2: GamePaths = {
  search: searchPath,
  fetch: fetchPath,
  exchange: exchangePath,
  leagues: leaguesPath,
  history: historyPath,
} as const;

/** One game's paths: the PoE2 ones are today's trade2 functions. */
export const pathsFor = (game: Game): GamePaths => (game === 'poe1' ? POE1 : POE2);
