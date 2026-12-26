// The renderer's league follows the daemon's (S16 R43, A7, amendment of 09.12.2026): main answers the renderer's league
// list filtered to the daemon's configured league, so EE2's and APT's "keep a listed league, else pick one" lands on the
// daemon's league at its next read, and the trade window is never refused for a league the daemon does not price.
import {
  parseJsonText,
  PoeLeaguesAnswerSchema,
  Trade2LeaguesAnswerSchema,
} from '@exile-workbench/contracts';
import { statusLeaguesOf } from '@exile-workbench/contracts/status';

export type FollowGame = 'poe1' | 'poe2';

/** The daemon's configured league of a game from a /status body, null with none or an unreadable body. */
export const configuredLeagueOf = (statusBody: string, game: FollowGame): string | null => {
  const text = parseJsonText(statusBody);
  const leagues = text.ok ? statusLeaguesOf(text.value) : null;
  if (leagues === null) {
    return null;
  }
  const league = game === 'poe2' ? leagues.config.poe2League : leagues.config.poe1League;
  return league === undefined || league === '' ? null : league;
};

/**
 * The list body with only `league`'s entry, or the body unchanged when the league is not in it, no league is set or
 * the body is no list (the renderer then shows the site's list as before).
 */
export const followLeague = (body: string, game: FollowGame, league: string | null): string => {
  if (league === null) {
    return body;
  }
  const text = parseJsonText(body);
  if (!text.ok) {
    return body;
  }
  if (game === 'poe2') {
    const list = Trade2LeaguesAnswerSchema.safeParse(text.value);
    const kept = list.success ? list.data.result.filter((entry) => entry.id === league) : [];
    return list.success && kept.length > 0 ? JSON.stringify({ ...list.data, result: kept }) : body;
  }
  const list = PoeLeaguesAnswerSchema.safeParse(text.value);
  const kept = list.success ? list.data.filter((entry) => entry.id === league) : [];
  return kept.length > 0 ? JSON.stringify(kept) : body;
};
