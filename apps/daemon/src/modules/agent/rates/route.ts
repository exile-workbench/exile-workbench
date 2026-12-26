// S34 R22: GET /v1/agent/rates. The tables are the price check's own: S8's view through the ninja peer (`view`, then
// `toAgentRates`), the stored PoE1 pass through the ninja-poe1 peer (`asked(league).pass`, as `price/index.ts` reads it:
// an ask with no fresh pass marks it wanted, S23 R25).
import {
  AgentRatesAnswerSchema,
  AgentRatesPoe1AnswerSchema,
  type LeagueId,
} from '@exile-workbench/contracts';
import { refusalOfMissingView, type NinjaView } from '@exile-workbench/pricing';
import {
  readAgentRates,
  type AgentRatesDeps,
  type AgentRatesRequest,
} from '@exile-workbench/trade';
import { z } from 'zod';
import type { Peers } from '../../../define-module.ts';
import { peerOff, serveQueryDoor, type AgentRouteParts, type Scoped } from '../plugin.ts';

type NinjaPeer = NonNullable<Peers['ninja']>;

/** A ready view always has rates (S8 R32); the guard only narrows the view for `refusalOfMissingView`. */
const missOf = (view: NinjaView) =>
  view.kind === 'missing'
    ? refusalOfMissingView(view)
    : { reason: 'unreadable', text: 'the newest PoE2 pass does not read' };

const poe2RatesOf = (
  ninja: NinjaPeer,
  league: LeagueId,
): ReturnType<NonNullable<AgentRatesDeps['poe2']>> => {
  const view = ninja.view(league);
  const answer = ninja.toAgentRates(view);
  return answer === null ? { ok: false, error: missOf(view) } : { ok: true, value: answer };
};

/** Each game's reader, present only while its module is registered and ready (R1). */
export const ratesDepsOf = ({ peers, leagueOf, view }: AgentRouteParts): AgentRatesDeps => {
  const ninja = peerOff(view, 'ninja') ? undefined : peers.ninja;
  const poe1 = peerOff(view, 'ninja-poe1') ? undefined : peers.ninjaPoe1;
  return {
    leagueOf,
    ...(ninja === undefined ? {} : { poe2: (league: LeagueId) => poe2RatesOf(ninja, league) }),
    ...(poe1 === undefined ? {} : { poe1: (league: LeagueId) => poe1.asked(league)?.pass ?? null }),
  };
};

/** The rates door over the module's parts. */
export const ratesDoorOf = (parts: AgentRouteParts) =>
  ({
    url: '/agent/rates',
    door: 'rates',
    schema: z.strictObject({ game: z.enum(['poe1', 'poe2']).optional() }),
    answer: z.union([AgentRatesAnswerSchema, AgentRatesPoe1AnswerSchema]),
    // The peer depends on the game: the door answers not-served for the game whose reader is absent.
    peer: null,
    run: async (request: AgentRatesRequest, signal: AbortSignal) =>
      readAgentRates(ratesDepsOf(parts), request, signal),
  }) as const;

export const registerRatesRoute = (scoped: Scoped, door: ReturnType<typeof ratesDoorOf>): void => {
  serveQueryDoor(scoped, door);
};
