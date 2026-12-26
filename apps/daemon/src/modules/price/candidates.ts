// The unique-candidates answer: the rates of the configured league, then the pricing run's candidatesRun.
import type { LeagueId, PriceRun, Result } from '@exile-workbench/contracts';
import { candidatesRun, runRatesOf } from '@exile-workbench/pricing';
import type { Peers } from '../../define-module.ts';
import { withWarningsAfter } from '../../price-warnings.ts';
import { refusalReply, type RefusalReply } from './refusal.ts';

type Candidates = { readonly base: string; readonly names: readonly string[] };

export type CandidatesDeps = {
  /** The ninja module's functions, absent when no ninja module runs: no rates. */
  readonly ninja: Peers['ninja'];
  /** The rates when the ninja module has none. Absent = no rates-fallback module. */
  readonly ratesFallback?: Peers['ratesFallback'] | undefined;
  /** 32 hex characters, the run id. */
  readonly rng: () => string;
};

const NO_RATES = 'no poe.ninja rates for the league yet';

/** The no-market run, or `no-rates` when the view gives no rate table, or the pricing run's own refusal. */
export const candidatesAnswer = (
  candidates: Candidates,
  league: LeagueId,
  deps: CandidatesDeps,
): Result<PriceRun, RefusalReply> => {
  const { ninja, ratesFallback } = deps;
  if (ninja === undefined) {
    return { ok: false, error: refusalReply('no-rates', NO_RATES) };
  }
  const view = ninja.view(league);
  const table = ninja.rateTableOf(view);
  // The fallback is asked only when poe.ninja has no table, so a poe.ninja-priced answer is no exchange demand.
  const fallback = table === null ? (ratesFallback?.ratesOf(league) ?? null) : null;
  const rates = runRatesOf({ ninja: table, view, fallback });
  if (!rates.ok) {
    return { ok: false, error: refusalReply('no-rates', rates.text ?? NO_RATES) };
  }
  const run = candidatesRun(
    { base: candidates.base, names: candidates.names, rates: rates.rates, league },
    { rng: deps.rng },
  );
  // A fallback table's warning rides on the answer as on a paid run.
  return run.ok
    ? withWarningsAfter(run, rates.warnings)
    : { ok: false, error: refusalReply(run.error.kind, run.error.error) };
};
