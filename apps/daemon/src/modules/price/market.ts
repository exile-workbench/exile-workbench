// A paid run's market and game parts (S6 R23, S23 R27-R29, R20): S8's PoE2 view or the stored PoE1 pass, the PoE1
// policy's ports on the run context, and S21's page progress per game: marketFor, poe1ContextOf, pageProgressOf.
import type { LeagueId, Result } from '@exile-workbench/contracts';
import { runRatesOf } from '@exile-workbench/pricing';
import type {
  LiquidityView,
  PricingDeps,
  PricingInput,
  RateTable,
  RunContext,
} from '@exile-workbench/pricing';
import type { Peers, RatesAsk } from '../../define-module.ts';
import type { Market, Poe1PaidDeps } from '../../poe1-run-parts.ts';
import { recordGoneWaiting, type GoneAsk, type GoneDeps } from './cancel.ts';
import { runProgressOf, type FlightProgress } from './progress.ts';
import { refusalReply, type RefusalReply } from './refusal.ts';

type Game = {
  readonly ninja: Peers['ninja'];
  readonly poe1?: Poe1PaidDeps | undefined;
  /** S37: absent = no rates-fallback module, S8's table alone. */
  readonly ratesFallback?: Peers['ratesFallback'];
};

const NO_RATES = 'no poe.ninja rates for the league yet';
const STOPPING = 'the daemon is stopping';

/** S8's view of the league, its rate table and priceExchange, else S37's fallback; no rates refuses no-rates. */
const marketOf = (game: Game, league: LeagueId): Result<Market, string> => {
  const { ninja, ratesFallback } = game;
  if (ninja === undefined) {
    return { ok: false, error: NO_RATES };
  }
  const view = ninja.view(league);
  const table = ninja.rateTableOf(view);
  // S37 N2: the fallback is asked only when poe.ninja has no table, so a poe.ninja-priced run is no exchange demand.
  const fallback = table === null ? (ratesFallback?.ratesOf(league) ?? null) : null;
  const run = runRatesOf({ ninja: table, view, fallback });
  if (!run.ok) {
    return { ok: false, error: run.text ?? NO_RATES };
  }
  const { rates, warnings } = run;
  return { ok: true, value: { view, rates, priceExchange: ninja.priceExchange, warnings } };
};

/** The run's market: PoE1's stored pass (S23 R27-R29) or S8's PoE2 view; the error is the no-rates text. */
export const marketFor = (
  game: Game,
  league: LeagueId,
  mode: PricingInput['mode'],
): Result<Market, string> => {
  if (game.poe1 === undefined) {
    return marketOf(game, league);
  }
  const market = game.poe1.market(league, mode);
  return market.ok ? market : { ok: false, error: market.error.text };
};

/** What `marketNow` reads of a paid ask: R7a's ask, its mode and what its `hung_up` row names. */
type WaitingAsk = RatesAsk &
  Omit<GoneAsk, 'origin' | 'category'> & {
    readonly input: {
      readonly mode: PricingInput['mode'];
      readonly item: { readonly category: string | null };
    };
  };

/**
 * S37 R7a: a paid run's market after its rates miss, if any, triggered the exchange read at the run's priority; the
 * wait ends with the read or the run's signal (its cancel or the daemon's stop), then `marketFor` reads afresh. Review
 * W3, R23a: a caller gone during the wait is its `hung_up` row and HUNG_UP, a daemon stop `stopping`, never no-rates.
 */
export const marketNow = async <
  D extends Game & GoneDeps & { readonly signal: AbortSignal },
  A extends WaitingAsk,
>(
  deps: D,
  ask: A,
  run: {
    readonly cancel: AbortSignal;
    readonly origin: string;
    /** The ask's own refusal record (`ask.ts` `fail`). */
    readonly fail: (deps: D, ask: A, reply: RefusalReply) => Promise<Result<never, RefusalReply>>;
  },
): Promise<
  | { readonly ok: true; readonly value: Market }
  | {
      readonly ok: false;
      readonly answer: Result<never, RefusalReply | Awaited<ReturnType<typeof recordGoneWaiting>>>;
    }
> => {
  const { cancel, origin } = run;
  await deps.ratesFallback?.ratesNow(ask, AbortSignal.any([deps.signal, cancel]));
  if (deps.signal.aborted) {
    return { ok: false, answer: await run.fail(deps, ask, refusalReply('stopping', STOPPING)) };
  }
  if (cancel.aborted) {
    const gone = { ...ask, origin, category: ask.input.item.category };
    return { ok: false, answer: { ok: false, error: await recordGoneWaiting(deps, gone) } };
  }
  const market = marketFor(deps, ask.league, ask.input.mode);
  if (market.ok) {
    return market;
  }
  return { ok: false, answer: await run.fail(deps, ask, refusalReply('no-rates', market.error)) };
};

/** S23 R3, R20: a PoE1 run's tables and APT's body builder on its context. */
export const poe1ContextOf = (
  poe1: Poe1PaidDeps | undefined,
): Pick<RunContext, 'poe1TierTable' | 'poe1Request'> =>
  poe1 === undefined ? {} : { poe1TierTable: poe1.tierTable(), poe1Request: poe1.request };

/**
 * S21 R13's progress: a PoE2 page's provisional by S4's rule; a PoE1 run's calls only (S21's provisional reads the
 * exalted rate a PoE1 pass has none of, D-S23X-30).
 */
export const pageProgressOf = (
  progress: FlightProgress,
  run: {
    readonly game: PricingInput['game'];
    readonly unit: 'exalted' | 'chaos' | 'divine';
    readonly rates: RateTable | null;
    readonly nowMs: () => number;
    readonly ownAccounts: readonly string[];
  },
): Pick<PricingDeps, 'onCall' | 'onPage'> => {
  const { game, unit, rates } = run;
  if (game !== 'poe2' || rates === null || unit === 'divine') {
    return { onCall: progress.onCall, onPage: () => undefined };
  }
  return runProgressOf(progress, () => ({
    nowMs: run.nowMs(),
    rates,
    ownAccounts: run.ownAccounts,
    unitAsked: unit,
  }));
};

/**
 * S13 R21: the learned liquidity of the run's league and category, read once per run. Absent = no liquidity module
 * (the M1 path, plan decision P3).
 */
export type RunLiquidity = (
  league: LeagueId,
  category: string | null,
) => { readonly view: LiquidityView } | { readonly unreadable: string };

/** S13 R21, R23: the run context's liquidity members from one read, none without a liquidity dep. */
export const liquidityOf = (
  liquidity: RunLiquidity | undefined,
  league: LeagueId,
  category: string | null,
): Pick<RunContext, 'liquidity' | 'liquidityError'> => {
  if (liquidity === undefined) {
    return {};
  }
  const read = liquidity(league, category);
  return 'view' in read
    ? { liquidity: read.view }
    : { liquidity: null, liquidityError: read.unreadable };
};
