// The schema cases of the build-site door (S43 R15, R20): the hand-written agent/agent-build-site.json and the values each schema must refuse.
import {
  AgentBuildSiteAnswerSchema,
  AgentBuildSiteQuerySchema,
  AgentBuildSiteRefusalSchema,
} from '../src/agent/build-site.ts';
import { at, commentFree, dropAt, setAt } from './agent-m3d-parse.ts';
import type { SchemaCase } from './mutate.ts';

const FILE = 'agent-build-site.json';

/** Every refusal code of the door. */
export const BUILD_SITE_CODES = [
  'link-unknown',
  'needs-browser',
  'not-found',
  'site-wait',
  'site-down',
  'not-a-build',
  'off',
] as const;

export const agentBuildSiteCases: readonly SchemaCase[] = [
  {
    name: 'AgentBuildSiteQuery',
    schema: AgentBuildSiteQuerySchema,
    parse: commentFree(AgentBuildSiteQuerySchema, 'AgentBuildSiteQuery'),
    fixtures: at(FILE, ['/request']),
    mutations: [
      dropAt('/request', ['link']),
      setAt('/request', ['link'], ''),
      setAt('/request', ['link'], 'x'.repeat(501)),
      setAt('/request', ['game'], 'poe2'),
    ],
  },
  {
    name: 'AgentBuildSiteAnswer',
    schema: AgentBuildSiteAnswerSchema,
    parse: commentFree(AgentBuildSiteAnswerSchema, 'AgentBuildSiteAnswer'),
    fixtures: at(FILE, ['/response', '/otherGameResponse']),
    mutations: [
      setAt('/response', ['ok'], false),
      setAt('/response', ['site'], 'youtube'),
      setAt('/response', ['game'], 'poe3'),
      setAt('/response', ['code'], ''),
      setAt('/response', ['fetchedAt'], 'today'),
      setAt('/response', ['author'], 'somebody'),
      setAt('/otherGameResponse', ['linkGame'], null),
      setAt('/otherGameResponse', ['askedAs'], 'poe3'),
      dropAt('/response', ['id']),
    ],
  },
  {
    name: 'AgentBuildSiteRefusal',
    schema: AgentBuildSiteRefusalSchema,
    parse: commentFree(AgentBuildSiteRefusalSchema, 'AgentBuildSiteRefusal'),
    fixtures: at(
      FILE,
      BUILD_SITE_CODES.map((code) => `/refusals/${code}`),
    ),
    mutations: [
      setAt('/refusals/not-found', ['code'], 'gone'),
      setAt('/refusals/not-found', ['message'], ''),
      setAt('/refusals/not-found', ['sites'], []),
      setAt('/refusals/site-wait', ['retryAfterS'], 0),
      setAt('/refusals/site-wait', ['retryAfterS'], 0.5),
      dropAt('/refusals/site-wait', ['retryAfterS']),
    ],
  },
] as const;
