// S43 R15, R20: GET /v1/agent/build-site: R3's strict query, then the module's one link door. Its refusal has a code of its own
// for the reader, so it registers on the scope as serveQueryDoor does and sends that body. No deadline here: the door ends by itself.
import {
  AgentBuildSiteAnswerSchema,
  AgentBuildSiteQuerySchema,
  AgentBuildSiteRefusalSchema,
  AgentRefusalSchema,
  type AgentBuildSiteRefusal,
} from '@exile-workbench/contracts';
import { readAgentQuery, type BuildSiteDoor } from '@exile-workbench/trade';
import { z } from 'zod';
import { callSignal, doorResponses, sendFailure, type Scoped } from '../plugin.ts';

const STATUS = {
  'link-unknown': 400,
  'needs-browser': 403,
  'not-found': 404,
  'site-wait': 429,
  'site-down': 502,
  'not-a-build': 502,
  off: 503,
} as const satisfies Record<AgentBuildSiteRefusal['code'], number>;

// A bad query answers the doors' own refusal.
const RefusalSchema = z.union([AgentBuildSiteRefusalSchema, AgentRefusalSchema]);

export const registerBuildSiteRoute = (
  { scope, doorOf, parts }: Scoped,
  door: BuildSiteDoor,
): void => {
  scope.get(
    doorOf('/agent/build-site', { door: 'build-site', cap: null }),
    { schema: { response: doorResponses(AgentBuildSiteAnswerSchema, RefusalSchema) } },
    async (request, reply) => {
      const at = request.url.indexOf('?');
      const query = at === -1 ? '' : request.url.slice(at);
      const read = readAgentQuery(query, AgentBuildSiteQuerySchema, 'build-site');
      if (!read.ok) {
        return sendFailure(reply, read.failure);
      }
      const outcome = await door(read.value.link, callSignal(request, reply, parts.signal));
      if (outcome.ok) {
        return outcome;
      }
      if (outcome.retryAfterS !== undefined) {
        void reply.header('Retry-After', String(outcome.retryAfterS));
      }
      return reply.code(STATUS[outcome.code]).send(outcome);
    },
  );
};
