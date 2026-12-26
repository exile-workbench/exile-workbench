// S16 R46 (amendment of 09.12.2026): a worker of a game whose configured league the trade site no longer lists stands
// down (its /status row reads `enabled: false`, /status.leagues names why) instead of failing every tick on the site's
// 400. An unknown list or no settings module never stands a worker down.
import type { Game } from '@exile-workbench/contracts';
import type { Peers } from './define-module.ts';

/** True only when the game's watch holds a list without its configured league; unknown or absent = false. */
export const leagueUnlisted = (peers: Pick<Peers, 'leagues'>, game: Game): boolean =>
  peers.leagues?.()[game].listed === false;

export const unlessUnlisted =
  (peers: Pick<Peers, 'leagues'>, game: Game, enabled: () => boolean) => (): boolean =>
    enabled() && !leagueUnlisted(peers, game);
