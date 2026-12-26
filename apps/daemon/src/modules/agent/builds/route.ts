// S35 R13-R15: GET /v1/agent/builds and GET /v1/agent/builds/summary over the builds peer's store of the asked game. The
// doors read the raw query themselves (`game` required before anything reads it as PoE1, the fixture's range texts), so
// they register on the scope as serveQueryDoor does, R1's peer check first. No grant, no request: a store read only.
import {
  AgentBuildsAnswerSchema,
  AgentBuildsSummaryAnswerSchema,
} from '@exile-workbench/contracts';
import { toAgentAnswer, type AgentAnswer } from '@exile-workbench/trade';
import type { FastifyReply } from 'fastify';
import type { z } from 'zod';
import {
  AGENT_SCOPE,
  doorResponses,
  peerOff,
  type AgentRouteParts,
  type Scoped,
} from '../plugin.ts';
import { listBuilds, summariseBuilds, type BuildsDoorDeps, type BuildsDoorReply } from './door.ts';

const PEER = 'builds';

type BuildsDoor<A> = {
  readonly url: string;
  readonly answer: z.ZodType;
  /** R1's peer check, then the door over the raw query. */
  readonly ask: (rawQuery: string) => BuildsDoorReply<A>;
};

/** The two builds doors over the module's parts; the peer `agentDoors` asks the list too (S43 R2). */
export const buildsDoorsOf = (parts: Pick<AgentRouteParts, 'peers' | 'leagueOf' | 'view'>) => {
  const deps: BuildsDoorDeps = {
    buildsFor: (game) => parts.peers.buildsFor?.(game),
    leagueOf: parts.leagueOf,
  };
  const doorOf = <A>(
    url: string,
    answer: z.ZodType,
    run: (deps: BuildsDoorDeps, rawQuery: string) => BuildsDoorReply<A>,
  ): BuildsDoor<A> => ({
    url,
    answer,
    ask: (rawQuery) =>
      peerOff(parts.view, PEER)
        ? {
            ok: false,
            answer: toAgentAnswer({
              kind: 'not-served',
              path: `${AGENT_SCOPE}${url}`,
              peer: PEER,
            }),
          }
        : run(deps, rawQuery),
  });
  return {
    list: doorOf('/agent/builds', AgentBuildsAnswerSchema, listBuilds),
    summary: doorOf('/agent/builds/summary', AgentBuildsSummaryAnswerSchema, summariseBuilds),
  } as const;
};

const sendAnswer = (reply: FastifyReply, answer: AgentAnswer): FastifyReply => {
  void reply.headers(answer.headers);
  return reply.code(answer.status).send(answer.body);
};

export const registerBuildsRoutes = (
  { scope, doorOf }: Scoped,
  doors: ReturnType<typeof buildsDoorsOf>,
): void => {
  for (const door of [doors.list, doors.summary]) {
    scope.get(
      doorOf(door.url, { door: 'builds', cap: null }),
      { schema: { response: doorResponses(door.answer) } },
      async (request, reply) => {
        const at = request.url.indexOf('?');
        const read = door.ask(at === -1 ? '' : request.url.slice(at));
        return Promise.resolve(read.ok ? read.answer : sendAnswer(reply, read.answer));
      },
    );
  }
};
