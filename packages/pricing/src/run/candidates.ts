// S4 X47, S6 R22: the no-market run of an unidentified unique whose base several uniques roll on. Pure, 0 spend,
// no command; its warning is the old door's (`src/Api/AgentPriceRoutes.cs:255, 1230-1236, 887-897`).
import {
  candidatesTail,
  ChaosSchema,
  CurrencyIdSchema,
  PRICE_RUN_VERSION,
  type Game,
  type LeagueId,
  type PriceRun,
  type Result,
} from '@exile-workbench/contracts';
import { noRatesRefusal } from '../ninja/refusal.ts';
import type { RateTable } from '../ninja/types.ts';
import { poe2Policy } from '../policy/poe2.ts';
import type { LadderPolicy, RateId } from '../policy/types.ts';
import type { PricingRefusal, RunContext } from '../types.ts';

/** `AgentPriceRoutes.cs:255`, then `<base>: <names joined by ", ">`. */
const UNID_SHARED_BASE = 'unidentified unique, not priced: several uniques roll on the base ';

type CandidatesInput = {
  readonly base: string;
  readonly names: readonly string[];
  readonly rates: RateTable;
  /** The daemon's PoE2 league, null when none is set (`no-league`). */
  readonly league: LeagueId | null;
};

/** R2's rule: a null, zero, negative or NaN rate is missing (fail closed). */
const rateOf = (rates: RateTable, id: RateId): number | null => {
  const chaos = rates.rateOf(CurrencyIdSchema.parse(id));
  return chaos === null || Number.isNaN(chaos) || chaos <= 0 ? null : chaos;
};

/** Nothing is spent and nothing is on the tape: the run sends no command. */
const refused = (kind: PricingRefusal['kind'], error: string): Result<never, PricingRefusal> => ({
  ok: false,
  error: { kind, error, retryAfterMs: null, spend: { searches: 0, fetches: 0 }, steps: [] },
});

type Resolved = {
  readonly game: Game;
  readonly league: LeagueId;
  readonly runId: string;
  readonly divine: number;
  /** Absent when the policy does not require it and the table has none. */
  readonly exalted: number | null;
};

const candidatesOf = (input: CandidatesInput, resolved: Resolved): PriceRun => {
  const { game, league, runId } = resolved;
  return {
    v: PRICE_RUN_VERSION,
    runId,
    game,
    league,
    form: 'itemText',
    status: 'no-market',
    price: null,
    divine: null,
    basis: null,
    band: null,
    info: null,
    floor: null,
    marketAsks: null,
    mode: null,
    medianChaos: null,
    medianAgeDays: null,
    priceFixing: false,
    outliersRemoved: 0,
    comparables: 0,
    freshCount: 0,
    stale: false,
    totalMatching: 0,
    droppedMine: 0,
    identified: false,
    rates: {
      divine: ChaosSchema.parse(resolved.divine),
      ...(resolved.exalted === null ? {} : { exalted: ChaosSchema.parse(resolved.exalted) }),
    },
    ratesFrom: input.rates.from,
    strictAnchor: null,
    countOracle: null,
    queryBody: null,
    modVector: [],
    droppedMods: [],
    loweredMins: false,
    soften: null,
    relaxedIdentity: [],
    unimposedMods: [],
    populationSwap: null,
    steps: [],
    rungs: [],
    dropOrderPreview: [],
    spend: { searches: 0, fetches: 0 },
    queryId: null,
    rung: null,
    listings: [],
    outliers: [],
    warnings: [`${UNID_SHARED_BASE}${input.base}${candidatesTail(input.names)}`],
    uniqueCandidates: [...input.names],
  };
};

/**
 * The policy's required rates refuse when missing (R2); an exalted rate the policy does not require is recorded only
 * when present, as `assembleRun` does (S23 R19).
 */
export const candidatesRun = (
  input: CandidatesInput,
  ctx: Pick<RunContext, 'rng'>,
  policy: LadderPolicy = poe2Policy,
): Result<PriceRun, PricingRefusal> => {
  const { league } = input;
  const { game, requiredRates } = policy;
  if (league === null) {
    return refused('no-league', `no ${game} league is set`);
  }
  const asked = { divine: rateOf(input.rates, 'divine'), exalted: rateOf(input.rates, 'exalted') };
  const missing = requiredRates.filter((id) => asked[id] === null);
  const { divine, exalted } = asked;
  if (missing.length > 0 || divine === null) {
    return refused(
      'no-rates',
      noRatesRefusal(missing, 'the run has no positive rate for them', game).text,
    );
  }
  return {
    ok: true,
    value: candidatesOf(input, { game, league, runId: ctx.rng(), divine, exalted }),
  };
};
