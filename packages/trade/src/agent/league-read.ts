// One zero-spend read of a game's configured league (S34 R4, R5): a door whose module is off and a game with no league answer why.
import type { Game, LeagueId } from '@exile-workbench/contracts';
import type { AgentDoorOutcome } from './refusal.ts';

/** A game's reader; `peer` names the module a missing one belongs to. */
export type LeagueReader<A> = {
  readonly peer: string;
  readonly read: ((league: LeagueId) => AgentDoorOutcome<A>) | null;
};

type Asked = {
  readonly path: string;
  readonly game: Game;
  readonly leagueOf: (game: Game) => LeagueId | null;
};

export const readLeague = <A>(
  { peer, read }: LeagueReader<A>,
  { path, game, leagueOf }: Asked,
): AgentDoorOutcome<A> => {
  if (read === null) {
    return { ok: false, failure: { kind: 'not-served', path, peer } };
  }
  const league = leagueOf(game);
  return league === null ? { ok: false, failure: { kind: 'no-league', game } } : read(league);
};
