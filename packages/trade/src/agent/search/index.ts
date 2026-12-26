// S34 R4, R5, R7, R8, R11-R17 (task S34-B): the trade search door's entry. Refusals before any read or grant, then the
// call's plan under the deadline and single flight; one archive line per call.
import type { AgentSearchRequest, LeagueId } from '@exile-workbench/contracts';
import { agentLine, type AgentArchiveLine } from '../archive-line.ts';
import { AGENT_DEADLINE_MS, withDeadline } from '../deadline.ts';
import { toAgentAnswer } from '../refusal.ts';
import { canonicalOf, hashOf, shapeHashOf } from './canonical.ts';
import {
  createProgress,
  type AgentSearchDeps,
  type Ask,
  type Progress,
  type SearchOutcome,
} from './deps.ts';
import { NOT_SECURABLE } from './fresh.ts';
import { answerOf, answerPlan, DEADLINE, fail, SEARCH_PATH } from './run.ts';

export type { AgentSearchDeps } from './deps.ts';

const DEFAULT_TOP = 10;
const DEFAULT_MAX_AGE_MINUTES = 60;

const isSecurable = (query: AgentSearchRequest['query']): boolean => {
  const status = query.query['status'];
  return (
    typeof status === 'object' && status !== null && Reflect.get(status, 'option') === 'securable'
  );
};

/** R14: a second call of one key waits for the first, then answers from its row. */
const singleFlight = async (
  deps: AgentSearchDeps,
  ask: Ask,
  run: () => Promise<SearchOutcome>,
): Promise<SearchOutcome> => {
  const key = `${ask.league}\n${ask.queryHash}`;
  const before = deps.inFlight.get(key);
  // Chained before any await, so a third call waits for the second.
  const mine = (async (): Promise<SearchOutcome> => {
    await before?.catch(() => undefined);
    return run();
  })();
  deps.inFlight.set(key, mine);
  try {
    return await mine;
  } finally {
    if (deps.inFlight.get(key) === mine) {
      deps.inFlight.delete(key);
    }
  }
};

/** R7: past the deadline after a paid search, the partial 200 its ids allow; a search in flight, its spend. */
const atDeadline = (ask: Ask, progress: Progress): SearchOutcome | null => {
  const { searchSent, fetchSent, searched } = progress.read();
  const spend = { searches: searchSent ? 1 : 0, fetches: fetchSent ? 1 : 0 };
  if (searched === null) {
    return searchSent ? fail(DEADLINE, spend) : null;
  }
  return answerOf(
    ask,
    { queryId: searched.queryId, total: searched.total, idsAvailable: searched.ids.length },
    {
      cached: false,
      ageMinutes: 0,
      spend,
      partial: true,
      fetchError: toAgentAnswer(DEADLINE).body.error,
      listings: [],
    },
  );
};

const askOf = (deps: AgentSearchDeps, request: AgentSearchRequest, league: LeagueId): Ask => {
  const canonical = canonicalOf(request.query);
  return {
    request,
    league,
    canonical,
    queryHash: hashOf(canonical),
    shapeHash: shapeHashOf(request.query),
    top: request.top ?? DEFAULT_TOP,
    offset: request.offset ?? 0,
    maxAgeMinutes: request.maxAgeMinutes ?? DEFAULT_MAX_AGE_MINUTES,
    now: deps.clock.wall.now(),
  };
};

const decide = async (
  deps: AgentSearchDeps,
  request: AgentSearchRequest,
  o: { readonly signal: AbortSignal; readonly arrivedAt: number },
): Promise<SearchOutcome> => {
  // R11, R4: refused before any read or grant.
  if (!isSecurable(request.query)) {
    return fail({ kind: 'bad-request', text: NOT_SECURABLE });
  }
  if (deps.league === null) {
    return fail({ kind: 'no-league', game: deps.game });
  }
  const ask = askOf(deps, request, deps.league);
  const progress = createProgress();
  return withDeadline<SearchOutcome>({
    monotonic: deps.clock.mono.now,
    setTimer: deps.clock.mono.setTimer,
    ms: AGENT_DEADLINE_MS.search,
    path: SEARCH_PATH,
    arrivedAt: o.arrivedAt,
    caller: o.signal,
    run: async (withdraw) =>
      singleFlight(deps, ask, async () =>
        answerPlan({ deps, ask, sending: { withdraw, progress } }),
      ),
    atDeadline: () => atDeadline(ask, progress),
  });
};

const lineOf = (
  deps: AgentSearchDeps,
  request: AgentSearchRequest,
  { outcome, ms }: { readonly outcome: SearchOutcome; readonly ms: number },
): AgentArchiveLine => {
  const refusal = outcome.ok ? null : toAgentAnswer(outcome.failure, outcome.spend);
  return agentLine({
    door: 'search',
    game: deps.game,
    request,
    status: refusal?.status ?? 200,
    answer: outcome.ok ? outcome.answer : refusal?.body,
    spend: outcome.ok ? outcome.answer.spend : (outcome.spend ?? null),
    ts: deps.clock.wall.now(),
    ms,
  });
};

/** The door's entry: the answer or failure for `toAgentAnswer`, its archive line appended before it returns (R8). */
export const runAgentSearch = async (
  deps: AgentSearchDeps,
  request: AgentSearchRequest,
  signal: AbortSignal,
): Promise<SearchOutcome> => {
  const arrivedAt = deps.clock.mono.now();
  const outcome = await decide(deps, request, { signal, arrivedAt });
  deps.archive(lineOf(deps, request, { outcome, ms: deps.clock.mono.now() - arrivedAt }));
  return outcome;
};
