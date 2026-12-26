// The ninja module's /status part: `passAgeMs` from memory, never a store read. The `ninja-poe2` workers row is the jobs module's.
import type { LeagueId } from '@exile-workbench/contracts';

type NinjaStatusDeps = {
  /** The configured PoE2 league, read per call. */
  readonly league: () => LeagueId | null;
  /** The runtime's in-memory pass age of a league. */
  readonly passAgeOf: (league: LeagueId) => number | null;
};

export const createNinjaStatus = (deps: NinjaStatusDeps) => ({
  /** Null with no league or while the league is not of interest. */
  passAgeMs: (): number | null => {
    const league = deps.league();
    return league === null ? null : deps.passAgeOf(league);
  },
});
