// The stored run a cache hit repeats (S6 R14): none or another run version is a miss, a body that does not parse is
// unreadable, a run on fallback rates past its source's servable window is a miss (S37 review W3), not a 48 h hit, and
// an insufficient_data run is a miss once THIN_CACHE_WINDOW_MS old. An exchange answer
// is repeated only while its own pass is held: offItsPass, servableRunOf.
import {
  parseJson,
  PRICE_RUN_VERSION,
  PriceRunSchema,
  type LeagueId,
  type PriceRun,
  type RatesFrom,
} from '@exile-workbench/contracts';
import { fallbackRatesStale, type PricingInput } from '@exile-workbench/pricing';
import { marketFor } from './market.ts';

/**
 * A thin answer's window, 15 min = the shortest window the daemon already serves a
 * price input for (the trade exchange's rates, EXCHANGE_SERVABLE_MS): a league's first-day market fills within hours, so
 * a 48 h thin hit hides the market that arrived. `no-market` needs none: S5 R14 never hits it.
 */
export const THIN_CACHE_WINDOW_MS = 900_000;

type StoredAnswer = {
  readonly answer: string;
  readonly answerV: number | null;
  readonly ts: number;
};

export type CachedRun<H> =
  | { readonly kind: 'miss' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'hit'; readonly run: PriceRun; readonly stored: H };

const thinExpired = (run: PriceRun, storedTs: number, nowMs: number): boolean =>
  run.status === 'insufficient_data' && nowMs - storedTs >= THIN_CACHE_WINDOW_MS;

/**
 * S5 R14 (14.12.2026): whether an exchange answer's pass is no longer the one held. Its price is that pass's own and a fresh
 * read costs no search; every other basis is the trade listings' and keeps its window.
 */
export const offItsPass = (
  run: Pick<PriceRun, 'basis' | 'ratesFrom'>,
  heldPass: () => RatesFrom | undefined,
): boolean => {
  if (run.basis !== 'exchange') {
    return false;
  }
  const held = heldPass();
  return (
    held?.bodySha256 !== run.ratesFrom.bodySha256 ||
    held.downloadedMs !== run.ratesFrom.downloadedMs
  );
};

/** S16 A16: a run stored before its game's league epoch priced a list that no longer holds. */
const beforeEpoch = (stored: StoredAnswer, epochMs: number | null): boolean =>
  epochMs !== null && stored.ts < epochMs;

type EpochClock = {
  readonly nowMs: () => number;
  readonly leagueEpochMs?: () => number | null;
};

/**
 * S16 A16: a run's recorder. A run whose game's epoch moved while it ran priced partly the old list: its row is recorded
 * at the run's start, so no later cache read repeats it; any other run records at its end as before.
 */
export const recordedAcrossEpoch = <D extends EpochClock>(deps: D): D => {
  const startMs = deps.nowMs();
  const epochAtStart = deps.leagueEpochMs?.() ?? null;
  const moved = (): boolean => (deps.leagueEpochMs?.() ?? null) !== epochAtStart;
  return { ...deps, nowMs: () => (moved() ? startMs : deps.nowMs()) };
};

export const cachedRunOf = <H extends StoredAnswer>(
  stored: H | null,
  nowMs: number,
  epochMs: number | null = null,
): CachedRun<H> => {
  if (stored?.answerV !== PRICE_RUN_VERSION || beforeEpoch(stored, epochMs)) {
    return { kind: 'miss' };
  }
  const parsed = parseJson(stored.answer, PriceRunSchema, 'PriceRun');
  if (!parsed.ok) {
    return { kind: 'unreadable' };
  }
  return fallbackRatesStale(parsed.value.ratesFrom, nowMs) ||
    thinExpired(parsed.value, stored.ts, nowMs)
    ? { kind: 'miss' }
    : { kind: 'hit', run: parsed.value, stored };
};

/** The stored run a hit of this ask repeats: cachedRunOf's, an exchange answer only while its pass is the one held. */
export const servableRunOf = <H extends StoredAnswer>(
  stored: H | null,
  deps: EpochClock & Parameters<typeof marketFor>[0],
  ask: { readonly league: LeagueId; readonly input: Pick<PricingInput, 'mode'> },
): CachedRun<H> => {
  const cached = cachedRunOf(stored, deps.nowMs(), deps.leagueEpochMs?.() ?? null);
  const heldPass = (): RatesFrom | undefined => {
    const market = marketFor(deps, ask.league, ask.input.mode);
    return market.ok ? market.value.rates?.from : undefined;
  };
  return cached.kind === 'hit' && offItsPass(cached.run, heldPass) ? { kind: 'miss' } : cached;
};
