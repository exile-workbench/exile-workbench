// The ninja module's /status part (S8 R33, spec Q9): `passAgeMs` from memory, never a store read. The `ninja-poe2` workers row is the jobs module's (S10 R2).
import type { LeagueId } from '@exile-workbench/contracts';

type NinjaStatusDeps = {
  /** The configured PoE2 league, read per call (R2). */
  readonly league: () => LeagueId | null;
  /** The runtime's in-memory pass age of a league (R33). */
  readonly passAgeOf: (league: LeagueId) => number | null;
};

export const createNinjaStatus = (deps: NinjaStatusDeps) => ({
  /** Null with no league or while the league is not of interest. */
  passAgeMs: (): number | null => {
    const league = deps.league();
    return league === null ? null : deps.passAgeOf(league);
  },
});
