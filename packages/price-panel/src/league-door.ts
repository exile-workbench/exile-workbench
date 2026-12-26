// The panel's league notice door (S16 R41, R42, amendment of 09.12.2026): the game's league watch through main's
// GET /ew/status, and Switch or Dismiss through main's POST /ew/league, which adds the token. A switch is done only once
// /status names the new league.
import {
  parseJsonText,
  StatusSchema,
  type Game,
  type LeagueWatch,
} from '@exile-workbench/contracts';
import { switchedPhaseOf, type LeagueSwitchPhase } from '@exile-workbench/contracts/league-notice';
import type { DoorFetch } from './adapter.ts';

const JSON_HEADERS = { 'content-type': 'application/json' } as const;

/** The game's watch from /ew/status, null when main or the daemon gives none. */
export const readLeagueWatch = async (
  fetch: DoorFetch,
  game: Game,
): Promise<LeagueWatch | null> => {
  const res = await fetch('/ew/status', { method: 'GET' });
  if (res.status !== 200) {
    return null;
  }
  const text = parseJsonText(await res.text());
  const status = text.ok ? StatusSchema.safeParse(text.value) : null;
  return status?.success === true ? (status.data.leagues?.[game] ?? null) : null;
};

const ErrorOf = (body: string): string => {
  const text = parseJsonText(body);
  const value = text.ok ? text.value : null;
  if (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof value.message === 'string'
  ) {
    return value.message;
  }
  return 'the daemon refused the switch';
};

/** One Switch: the phase it ends in, read back from /status (the old league stays named on a failure). */
export const switchLeague = async (
  fetch: DoorFetch,
  choice: { readonly game: Game; readonly league: string },
): Promise<{ readonly phase: LeagueSwitchPhase; readonly watch: LeagueWatch | null }> => {
  const res = await fetch('/ew/league', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ action: 'switch', ...choice }),
  });
  const body = await res.text();
  const watch = await readLeagueWatch(fetch, choice.game);
  if (res.status !== 200) {
    return { phase: { kind: 'failed', league: choice.league, reason: ErrorOf(body) }, watch };
  }
  return { phase: switchedPhaseOf(choice.league, watch?.configured ?? null), watch };
};

/** One Dismiss of the offered league; the watch read again. */
export const dismissLeague = async (
  fetch: DoorFetch,
  choice: { readonly game: Game; readonly league: string },
): Promise<LeagueWatch | null> => {
  await fetch('/ew/league', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ action: 'dismiss', ...choice }),
  });
  return readLeagueWatch(fetch, choice.game);
};
