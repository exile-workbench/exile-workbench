// S34 R10 (D-S34-5, D-S34-7): GET /v1/status = the status module's one Status plus config.league and the strict agent
// member; no egress list and no private module detail (the Status contract holds none).
import {
  AgentRefusalSchema,
  AgentStatusV1Schema,
  ApiErrorSchema,
  type AgentStatusV1,
  type Status,
  type StatusAgent,
} from '@exile-workbench/contracts';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import type { Peers } from '../../define-module.ts';

/** S35 R7: the character allowance while no character peer answers it. */
const CHARACTER_CAP = 20;

/** The agent member /status and /v1/status send while the module runs (R10). */
export const agentStatusOf = (
  counters: { readonly searches: () => number; readonly fetches: () => number },
  peers: Pick<Peers, 'agentCharacters'>,
): StatusAgent => ({
  searchesThisHour: counters.searches(),
  fetchesThisHour: counters.fetches(),
  cap: null,
  fetchCap: null,
  characterCallsThisHour: peers.agentCharacters?.callsThisHour() ?? 0,
  characterCap: peers.agentCharacters?.cap ?? CHARACTER_CAP,
});

type StatusV1Sources = {
  /** The status module's builder, one call per request; undefined = no status module (a bug: the route answers 500). */
  readonly status: () => Status | undefined;
  /** `leagueOf('poe1')`, null when unset. */
  readonly league: () => string | null;
  readonly agent: () => StatusAgent;
};

const statusV1Of = (sources: StatusV1Sources): AgentStatusV1 => {
  const status = sources.status();
  if (status === undefined) {
    throw new Error('no status module');
  }
  const { config, ...rest } = status;
  // `agent` below replaces the one /status sent: both read the same counters.
  return {
    ...rest,
    config: { ...config, league: sources.league() ?? '' },
    agent: sources.agent(),
  };
};

/** Adds GET /status under the scope (the url is scope-relative); the token guard covers it, unlike GET /status. */
export const registerStatusV1Route = (scope: FastifyInstance, sources: StatusV1Sources): void => {
  scope.withTypeProvider<ZodTypeProvider>().get(
    '/status',
    {
      schema: {
        response: {
          ...GUARD_REPLIES,
          200: AgentStatusV1Schema,
          500: z.union([AgentRefusalSchema, ApiErrorSchema]),
        },
      },
    },
    () => statusV1Of(sources),
  );
};
