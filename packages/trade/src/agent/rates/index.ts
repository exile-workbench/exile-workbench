// S34 R22 (task S34-D): GET /v1/agent/rates, a zero-spend read of the table the price check uses: PoE2 S8's view, PoE1
// the stored dense pass. No request and no grant (R5); a missing table answers its reason, never another game's rates.
import {
  ChaosSchema,
  CurrencyIdSchema,
  type AgentRatesAnswer,
  type AgentRatesPoe1Answer,
  type CurrencyId,
  type Game,
  type LeagueId,
  type Result,
} from '@exile-workbench/contracts';
import { readLeague, type LeagueReader } from '../league-read.ts';
import type { AgentDoorOutcome, AgentFailure } from '../refusal.ts';

const PATH = '/v1/agent/rates';

/** The old PoB client's own text for a PoE1 league with no servable pass (`agent-trade-search.json` `errors.noRates`). */
const NO_POE1_RATES = 'no rates archived for the configured league';

/** The ids the PoE1 table may price (`poe1RatesOf`); one it answers null for is left out, never guessed. */
const POE1_IDS = ['chaos', 'divine', 'exalted'] as const;

/** Why S8's view has no rates, as `refusalOfMissingView` words it. */
export type AgentRatesMiss =
  { readonly reason: 'no-league' } | { readonly reason: string; readonly text: string };

/** The stored PoE1 pass the price check reads (`Poe1Pass`): its rate table, null without a divine rate, and download time. */
type AgentPoe1Rates = {
  readonly rates: { readonly rateOf: (currency: CurrencyId) => number | null } | null;
  readonly downloadedMs: number;
};

/** The door's collaborators. A missing reader = its module is off. */
export type AgentRatesDeps = {
  readonly leagueOf: (game: Game) => LeagueId | null;
  /** S8: `toAgentRates` over the ninja peer's `view(league)`, the view the PoE2 price check reads. */
  readonly poe2?: (league: LeagueId) => Result<AgentRatesAnswer, AgentRatesMiss>;
  /** S23: `ninjaPoe1.asked(league)?.pass`, the pass a PoE1 price check reads; null with none stored. */
  readonly poe1?: (league: LeagueId) => AgentPoe1Rates | null;
};

/** The query as the route read it strictly: `game` absent = PoE1 (S34 R4). */
export type AgentRatesRequest = { readonly game?: Game | undefined };

type Answer = AgentRatesAnswer | AgentRatesPoe1Answer;

const refused = (failure: AgentFailure): AgentDoorOutcome<Answer> => ({ ok: false, failure });

const poe2Rates = (
  read: NonNullable<AgentRatesDeps['poe2']>,
  league: LeagueId,
): AgentDoorOutcome<Answer> => {
  const rates = read(league);
  if (rates.ok) {
    return { ok: true, answer: rates.value };
  }
  const miss = rates.error;
  return 'text' in miss
    ? refused({ kind: 'unavailable', text: miss.text })
    : refused({ kind: 'no-league', game: 'poe2' });
};

const poe1Rates = (pass: AgentPoe1Rates | null, league: LeagueId): AgentDoorOutcome<Answer> => {
  const priced = POE1_IDS.flatMap((id) => {
    const rate = pass?.rates?.rateOf(CurrencyIdSchema.parse(id)) ?? null;
    return rate === null || Number.isNaN(rate) || rate <= 0
      ? []
      : [[id, ChaosSchema.parse(rate)] as const];
  });
  // A table with no divine rate refuses every PoE1 price (`poe1RatesOf`): the door serves none either.
  if (pass === null || !priced.some(([id]) => id === 'divine')) {
    return refused({ kind: 'unavailable', text: NO_POE1_RATES });
  }
  return {
    ok: true,
    answer: {
      ok: true,
      league,
      fetchedAt: new Date(pass.downloadedMs).toISOString(),
      rates: Object.fromEntries(priced),
    },
  };
};

/** Each game's reader as one read of the league; `peer` names the module a missing reader belongs to. */
const readerOf = (deps: AgentRatesDeps, game: Game): LeagueReader<Answer> => {
  const { poe1, poe2 } = deps;
  if (game === 'poe2') {
    return { peer: 'ninja', read: poe2 === undefined ? null : (league) => poe2Rates(poe2, league) };
  }
  return {
    peer: 'ninja-poe1',
    read: poe1 === undefined ? null : (league) => poe1Rates(poe1(league), league),
  };
};

const ratesOf = (deps: AgentRatesDeps, game: Game): AgentDoorOutcome<Answer> =>
  readLeague(readerOf(deps, game), { path: PATH, game, leagueOf: deps.leagueOf });

export const readAgentRates: (
  deps: AgentRatesDeps,
  request: AgentRatesRequest,
  signal: AbortSignal,
) => Promise<AgentDoorOutcome<Answer>> = async (deps, request) =>
  Promise.resolve(ratesOf(deps, request.game ?? 'poe1'));
