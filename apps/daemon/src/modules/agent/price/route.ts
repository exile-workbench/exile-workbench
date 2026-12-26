// S34 R18-R21: POST /v1/agent/price/item: R1's peer, R3's strict body, then the price door over the price module's
// own paid ask (the `agentPrice` peer), the configured league and the module's hour counters.
import {
  AgentPriceItemAnswerPoe1Schema,
  AgentPriceItemAnswerSchema,
  AgentPriceItemRequestSchema,
  AgentPriceRefusalSchema,
} from '@exile-workbench/contracts';
import { runAgentPrice, type AgentPriceDeps } from '@exile-workbench/trade';
import { z } from 'zod';
import { serveBodyDoor, type AgentRouteParts, type Scoped } from '../plugin.ts';

const PATH = '/v1/agent/price/item';
const PEER = 'price';

/** The module's clocks and its archive appender (absent = none composed). */
export type PriceRouteDeps = Pick<AgentPriceDeps, 'monotonic' | 'setTimer' | 'nowMs' | 'archive'>;

/** The price door over the module's parts: the price module holds its flights, the door holds nothing. */
export const priceDoorOf = (parts: AgentRouteParts, deps: PriceRouteDeps) =>
  ({
    url: '/agent/price/item',
    door: 'price',
    schema: AgentPriceItemRequestSchema,
    answer: z.union([AgentPriceItemAnswerSchema, AgentPriceItemAnswerPoe1Schema]),
    refusal: AgentPriceRefusalSchema,
    peer: PEER,
    run: async (
      request: Parameters<typeof runAgentPrice>[1],
      signal: AbortSignal,
    ): ReturnType<typeof runAgentPrice> => {
      const arrivedAt = deps.monotonic();
      const ask = parts.peers.agentPrice;
      return ask === undefined
        ? { ok: false, failure: { kind: 'not-served', path: PATH, peer: PEER } }
        : runAgentPrice(
            {
              ...deps,
              ask,
              league: parts.leagueOf,
              counters: { search: parts.searches, fetch: parts.fetches },
              arrivedAt,
              // R6: the session's values, scrubbed from GGG's echoed text, as the search door does.
              secrets: await parts.sessionSecrets(),
            },
            request,
            signal,
          );
    },
  }) as const;

export const registerPriceRoute = (scoped: Scoped, deps: PriceRouteDeps): void => {
  serveBodyDoor(scoped, priceDoorOf(scoped.parts, deps));
};
