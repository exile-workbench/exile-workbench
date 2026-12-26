// A trade error in a league the trade site no longer lists (live 09.12.2026: every search in an ended league answered
// 400 `Invalid query`, whatever the body): the refusal is no-league and names the league and the listed ones.
import type { LeagueId, PoeLeaguesAnswer, Trade2LeaguesAnswer } from '@exile-workbench/contracts';
import type { PricingRefusal } from '@exile-workbench/pricing';
import type { ClientResult, Trade2Client } from '@exile-workbench/trade';

/** A run's own caller label for the list read: S34 R5, an agent run asks at its own priority and origin. */
export type LeaguesCaller = { readonly priority: 'agent'; readonly origin: string };

/** The league ids the trade site lists, null when unknown; the read ends when the run's signal aborts. */
export type ListedLeagues = (
  signal: AbortSignal,
  caller?: LeaguesCaller,
) => Promise<readonly string[] | null>;

/** A game client's leagues read (S3 R26, S22 R5): the held answer and the failed refresh beside it. */
type LeaguesRead<A> = (
  input: Parameters<Trade2Client['leagues']>[0],
) => Promise<ClientResult<{ readonly answer: A; readonly lastError: unknown }>>;

/** PoE2's answer `{ result: [...] }`. */
export const poe2LeagueIds = (answer: Trade2LeaguesAnswer): readonly string[] =>
  answer.result.map((league) => league.id);

/** PoE1's answer, a bare list. */
export const poe1LeagueIds = (answer: PoeLeaguesAnswer): readonly string[] =>
  answer.map((league) => league.id);

/**
 * A game's list through its client: from memory under 3 600 000 ms, else one GET in family trade-data through the
 * bank; null when the trade module is off, the read failed or the held list's refresh failed.
 */
export const listedLeaguesOf =
  <A>(read: LeaguesRead<A> | undefined, idsOf: (answer: A) => readonly string[]): ListedLeagues =>
  async (signal, caller) => {
    if (read === undefined) {
      return null;
    }
    const got = await read({ priority: 'click', origin: 'overlay', ...caller, signal });
    // A list kept beside a failed refresh may predate a league launch: no evidence against the league.
    if (!got.ok || got.value.lastError !== null) {
      return null;
    }
    return idsOf(got.value.answer);
  };

/**
 * The refusal as answered: a `trade-error` in a league the list lacks is `no-league` and names both, for an agent run
 * still `trade-error` (its door words `no-league` itself, so the names would be lost); any other kind reads no list. An
 * empty or unknown list is no evidence, so the site's refusal stays as it is.
 */
export const leagueRefusal = async (
  listed: ListedLeagues | undefined,
  refusal: {
    readonly kind: PricingRefusal['kind'];
    readonly error: string;
    readonly league: LeagueId;
    readonly signal: AbortSignal;
    readonly caller?: LeaguesCaller;
  },
): Promise<Pick<PricingRefusal, 'kind' | 'error'>> => {
  const { kind, error, league, signal, caller } = refusal;
  if (kind !== 'trade-error' || listed === undefined) {
    return { kind, error };
  }
  const ids = await listed(signal, caller);
  if (ids === null || ids.length === 0 || ids.includes(league)) {
    return { kind, error };
  }
  return {
    kind: caller === undefined ? 'no-league' : kind,
    error: `the trade site does not list the league ${league} (it lists ${ids.join(', ')}): ${error}`,
  };
};
