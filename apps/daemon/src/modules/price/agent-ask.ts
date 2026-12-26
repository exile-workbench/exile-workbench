// S34 R19: the agent door's call options on the paid ask: its trade calls at priority `agent` (S3's facade, a
// Decorator), its cache window `maxAgeMinutes` (0 = never replay). Absent, the overlay's ask is unchanged.
import { createHash } from 'node:crypto';
import type { LeagueId } from '@exile-workbench/contracts';
import type { RunContext } from '@exile-workbench/pricing';
import type { Trade2Client } from '@exile-workbench/trade';
import type { LeaguesCaller } from './unlisted-league.ts';

const MINUTE_MS = 60_000;

/** S34 R19: the run's trade calls at priority `agent`, origin `agent-price`; the cache window is `maxAgeMinutes`. */
export type AgentAsk = {
  readonly priority: 'agent';
  readonly tradeOrigin: 'agent-price';
  readonly maxAgeMinutes: number;
  /** S42 D-S42-5: the most searches of the run, sweeps included, the held rolls' one retry (S4 R13) beside them; absent = S4's own budgets. */
  readonly maxSearches?: number;
};

/** The run's pace as its context members: a player waits, so his run asks ahead (S4 R49); an agent's has its own search limit. */
export const paceOf = (
  agent: AgentAsk | undefined,
): Pick<RunContext, 'maxSearches' | 'asksAhead'> => {
  if (agent === undefined) {
    return { asksAhead: true };
  }
  return agent.maxSearches === undefined ? {} : { maxSearches: agent.maxSearches };
};

/**
 * The key of an ask's cache, flight and row. A limited run is another question than the same item's full one: with a key
 * of its own (the limit and the listings left out in it) it never answers an overlay click, nor a full run it.
 */
export const keyOf = (
  rung0Hash: string,
  ask: { readonly maxSearches?: number; readonly excludeListingIds: readonly string[] },
): string =>
  ask.maxSearches === undefined
    ? rung0Hash
    : createHash('sha256')
        .update(JSON.stringify([rung0Hash, ask.maxSearches, ask.excludeListingIds]))
        .digest('hex');

type TradeCalls = Pick<Trade2Client, 'search' | 'fetch'>;

/** The facade the run sends through: the agent's priority on every call, else S3's as it is. */
export const atPriority = (trade2: TradeCalls, agent: AgentAsk | undefined): TradeCalls =>
  agent === undefined
    ? trade2
    : {
        search: async (input) => trade2.search({ ...input, priority: agent.priority }),
        fetch: async (input) => trade2.fetch({ ...input, priority: agent.priority }),
      };

/** The cache window: the agent's `maxAgeMinutes`, else the overlay's. */
export const cacheWindowMs = (agent: AgentAsk | undefined, overlayMs: number): number =>
  agent === undefined ? overlayMs : agent.maxAgeMinutes * MINUTE_MS;

/**
 * The league-list read of a refused run (`leagueRefusal`): its league, and for an agent run its own priority and origin
 * (S34 R5); the overlay's read stays as it is.
 */
export const asked = <R extends object>(
  ask: { readonly league: LeagueId; readonly agent?: AgentAsk },
  refusal: R,
): R & { readonly league: LeagueId; readonly caller?: LeaguesCaller } => {
  const { agent } = ask;
  return agent === undefined
    ? { ...refusal, league: ask.league }
    : {
        ...refusal,
        league: ask.league,
        caller: { priority: agent.priority, origin: agent.tradeOrigin },
      };
};

/** Whether the ask reads the cache: not on `refresh`, not with `maxAgeMinutes` 0. */
export const readsCache = (ask: {
  readonly refresh: boolean;
  readonly agent?: AgentAsk;
}): boolean => !ask.refresh && ask.agent?.maxAgeMinutes !== 0;
