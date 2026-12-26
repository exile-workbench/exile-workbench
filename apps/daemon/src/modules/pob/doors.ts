// The pob module's way to characters, links and ladder builds (S43 R2, R53; Adapter: the peer `agentDoors` to the package's `DoorsPort`). Read at each call, so the agent module may be off or start later.
import type { DoorRefusal, DoorsPort } from '@exile-workbench/pob';
import { type AgentAnswer, type AgentFailure, toAgentAnswer } from '@exile-workbench/trade';
import type { Peers } from '../../define-module.ts';

type AgentDoors = NonNullable<Peers['agentDoors']>;

const OFF = {
  ok: false,
  code: 'off',
  message:
    'the part of the daemon that asks GGG, the build sites and the ladder archive is off, a file, a code and the held builds need none of it',
} as const satisfies DoorRefusal;

const inRouteWords = ({ body }: AgentAnswer): DoorRefusal => ({
  ok: false,
  code: 'daemon-refused',
  message: body.error,
  ...(body.retryAfterSec === undefined ? {} : { retryAfterS: body.retryAfterSec }),
});

const refusalOf = (failure: AgentFailure): DoorRefusal => {
  const said = inRouteWords(toAgentAnswer(failure));
  return failure.kind === 'not-served' ? { ...said, code: 'off' } : said;
};

export const createDoors = (peers: Pick<Peers, 'agentDoors'>): DoorsPort => {
  // A door of the peer, or `off` when the part that has it is not there.
  const asked = async <Answer>(
    ask: (doors: AgentDoors) => Promise<Answer>,
  ): Promise<Answer | typeof OFF> => (peers.agentDoors === undefined ? OFF : ask(peers.agentDoors));
  return {
    character: async (request, signal) =>
      asked(async ({ character }) => {
        const outcome = await character(request, signal);
        return outcome.ok ? outcome.answer : refusalOf(outcome.failure);
      }),
    characters: async (request, signal) =>
      asked(async ({ characters }) => {
        const outcome = await characters(request, signal);
        return outcome.ok ? outcome.answer : refusalOf(outcome.failure);
      }),
    buildSite: async (request, signal) =>
      asked(async ({ buildSite }) => buildSite(request, signal)),
    ladder: async (request, signal) =>
      asked(async ({ ladder }) => {
        const outcome = await ladder(request, signal);
        return outcome.ok ? outcome.answer : inRouteWords(outcome.answer);
      }),
  };
};
