// The agent family's schema cases (S1 R25, R28, AC28): the scrubbed pricer contracts, each under its strict schema and its partial view.
import type { z } from 'zod';
import {
  AgentPriceItemAnswerPartialSchema,
  AgentPriceItemAnswerSchema,
  AgentPriceItemRequestPartialSchema,
  AgentPriceItemRequestSchema,
  parseAgentPriceItemAnswer,
} from '../src/agent/price.ts';
import { withoutComment } from '../src/agent/partial.ts';
import { AgentRatesAnswerPartialSchema, AgentRatesAnswerSchema } from '../src/agent/rates.ts';
import {
  AgentPriceRefusalPartialSchema,
  AgentPriceRefusalSchema,
  AgentRefusalPartialSchema,
  AgentRefusalSchema,
} from '../src/agent/refusal.ts';
import {
  AgentSearchAnswerPartialSchema,
  AgentSearchAnswerSchema,
  AgentSearchListingPartialSchema,
  AgentSearchListingSchema,
  AgentSearchRequestPartialSchema,
  AgentSearchRequestSchema,
} from '../src/agent/search.ts';
import { parseWith } from '../src/common/parse.ts';
import type { FixtureRef, MutationRow, SchemaCase } from './mutate.ts';
import { agentBuildSiteCases } from './agent-build-site.cases.ts';
import { answerFile, PAGE_ANSWER_CASES } from './price-answer.cases.ts';

export const AGENT_SEARCH_FILE = 'packages/contracts/fixtures/agent/agent-trade-search.json';
export const AGENT_PRICE_FILE = 'packages/contracts/fixtures/agent/agent-price-item-poe2.json';
export const AGENT_RATES_FILE = 'packages/contracts/fixtures/agent/agent-rates-poe2.json';

/** The search door's kept answers (AC28 names all but pageAgainResponse, kept too). */
export const SEARCH_ANSWERS = [
  'response',
  'pageResponse',
  'pageAgainResponse',
  'emptyPage',
  'partialResponse',
  'poe2Response',
  'nearResponse',
] as const;

/** The search door's kept error bodies (the old routing case and `blocked` were dropped by the scrub, R10). */
export const SEARCH_ERRORS = [
  'rateLimited',
  'sessionRefused',
  'stopping',
  'noLeague',
  'noPoe2League',
  'poe2StoreDown',
  'badGame',
  'archiveUnreachable',
  'budget',
  'unauthorized',
  'badRequest',
  'badOffset',
  'noRates',
] as const;

export const SEARCH_REQUESTS = [
  'request',
  'pageRequest',
  'weightedRequest',
  'nearRequest',
  'poe2Request',
] as const;

export const PRICE_ANSWERS = ['ringText', 'uncutGemText'] as const;

export const PRICE_ERRORS = [
  'itemForm',
  'itemFormMember',
  'kindNotPorted',
  'lineNotRead',
  'unidentified',
  'unmappedLine',
  'badGame',
  'noLeague',
  'noRates',
  'storeUnavailable',
] as const;

/** The price door's error requests that carry a whole item text, so a valid body. */
export const PRICE_REQUESTS = ['unidentified', 'unmappedLine'] as const;

const refs = (
  file: string,
  labels: readonly string[],
  at: (label: string) => string,
): FixtureRef[] => labels.map((label) => ({ file: `${file}#${at(label)}`, label }));

const searchAnswers = (): FixtureRef[] =>
  refs(AGENT_SEARCH_FILE, SEARCH_ANSWERS, (label) => `/${label}`);
const searchErrors = (): FixtureRef[] =>
  refs(AGENT_SEARCH_FILE, SEARCH_ERRORS, (label) => `/errors/${label}/body`);
const searchRequests = (): FixtureRef[] =>
  refs(AGENT_SEARCH_FILE, SEARCH_REQUESTS, (label) => `/${label}`);
const searchListings = (): FixtureRef[] => [
  { file: `${AGENT_SEARCH_FILE}#/sparse/listing`, label: 'sparse' },
  { file: `${AGENT_SEARCH_FILE}#/response/listings/0`, label: 'response.0' },
  { file: `${AGENT_SEARCH_FILE}#/poe2Response/listings/1`, label: 'poe2Response.1' },
];
const priceAnswers = (): FixtureRef[] =>
  refs(AGENT_PRICE_FILE, PRICE_ANSWERS, (label) => `/cases/${label}/response`);
const priceErrors = (): FixtureRef[] =>
  refs(AGENT_PRICE_FILE, PRICE_ERRORS, (label) => `/errors/${label}/response`);
const priceRequests = (): FixtureRef[] =>
  refs(AGENT_PRICE_FILE, PRICE_REQUESTS, (label) => `/errors/${label}/request`);
const ratesAnswers = (): FixtureRef[] => [
  { file: `${AGENT_RATES_FILE}#/response`, label: 'response' },
];

/** The partial view parse of AC28: the contract with its `comment` removed. */
const partialParse =
  (schema: z.ZodType, name: string): SchemaCase['parse'] =>
  (raw) =>
    parseWith(schema, name, withoutComment(raw));

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A page-price-item-poe2 answer as the agent door answers it: PriceAnswer without `shown`. */
const withoutShown = (raw: unknown): unknown =>
  isRecord(raw) ? Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'shown')) : raw;

type CaseSpec = Omit<SchemaCase, 'parse'>;

const strictCase = (spec: CaseSpec): SchemaCase => ({
  ...spec,
  parse: partialParse(spec.schema, spec.name),
});

const partialCase = (spec: CaseSpec): SchemaCase =>
  strictCase({ ...spec, name: `${spec.name}Partial` });

const set = (fixture: string, path: MutationRow['path'], value: unknown): MutationRow => ({
  fixture,
  label: `${fixture} ${path.join('.')} ${JSON.stringify(value)}`,
  path,
  op: 'set',
  value,
});

const del = (fixture: string, path: MutationRow['path']): MutationRow => ({
  fixture,
  label: `${fixture} delete ${path.join('.')}`,
  path,
  op: 'delete',
});

/** The `shape` members marked true in agent-price-item-poe2.json. */
export const AGENT_PRICE_REQUIRED_MEMBERS = [
  'ok',
  'league',
  'game',
  'status',
  'price',
  'divine',
  'rates',
  'ratesFrom',
  'basis',
  'band',
  'floor',
  'comparables',
  'queryId',
  'rung',
  'spend',
  'cached',
  'ageMinutes',
  'form',
  'warnings',
] as const;

const pageAnswers = (): FixtureRef[] =>
  PAGE_ANSWER_CASES.map((label) => ({
    file: answerFile(label),
    label,
  }));

export const agentCases: readonly SchemaCase[] = [
  strictCase({
    name: 'AgentSearchRequest',
    schema: AgentSearchRequestSchema,
    fixtures: searchRequests(),
    mutations: [
      del('request', ['purpose']),
      del('request', ['query']),
      set('request', ['query', 'query'], 'x'),
      set('request', ['top'], 11),
      set('request', ['offset'], 100),
      set('request', ['maxAgeMinutes'], -1),
      set('request', ['purpose'], '   '),
      set('request', ['purpose'], 'a\u0007b'),
      set('request', ['build'], 'b'.repeat(501)),
      set('request', ['game'], 'POE2'),
      set('request', ['league'], 'Allflame'),
    ],
  }),
  partialCase({
    name: 'AgentSearchRequest',
    schema: AgentSearchRequestPartialSchema,
    fixtures: searchRequests(),
    mutations: [set('request', ['top'], 0), set('request', ['league'], 'Allflame')],
  }),
  strictCase({
    name: 'AgentSearchAnswer',
    schema: AgentSearchAnswerSchema,
    fixtures: searchAnswers(),
    mutations: [
      del('response', ['queryId']),
      del('response', ['listings']),
      set('response', ['ok'], false),
      set('response', ['total'], -1),
      set('response', ['spend', 'searches'], 15),
      set('response', ['blocked'], []),
      set('response', ['match'], 'exact'),
      del('pageResponse', ['replayOf']),
      set('pageResponse', ['match'], 'loose'),
      set('response', ['listings', 0, 'online'], 'yes'),
      set('response', ['listings', 0, 'id'], 'not-an-id'),
    ],
  }),
  partialCase({
    name: 'AgentSearchAnswer',
    schema: AgentSearchAnswerPartialSchema,
    fixtures: searchAnswers(),
    mutations: [set('response', ['ok'], false), set('response', ['blocked'], [])],
  }),
  strictCase({
    name: 'AgentSearchListing',
    schema: AgentSearchListingSchema,
    fixtures: searchListings(),
    mutations: [
      del('sparse', ['online']),
      set('response.0', ['price', 'currency'], 'Chaos Orb'),
      set('sparse', ['divine'], -1),
      set('sparse', ['item'], 'x'),
      set('sparse', ['whisper'], 'w'),
    ],
  }),
  partialCase({
    name: 'AgentSearchListing',
    schema: AgentSearchListingPartialSchema,
    fixtures: searchListings(),
    mutations: [set('sparse', ['online'], 'yes')],
  }),
  strictCase({
    name: 'AgentRefusal',
    schema: AgentRefusalSchema,
    fixtures: searchErrors(),
    mutations: [
      del('stopping', ['error']),
      set('stopping', ['ok'], true),
      set('rateLimited', ['retryAfterSec'], 0),
      del('budget', ['retryAfterSec']),
      set('stopping', ['spend'], { searches: 0, fetches: 0 }),
    ],
  }),
  partialCase({
    name: 'AgentRefusal',
    schema: AgentRefusalPartialSchema,
    fixtures: searchErrors(),
    mutations: [set('stopping', ['reason'], 'stopping')],
  }),
  strictCase({
    name: 'AgentPriceRefusal',
    schema: AgentPriceRefusalSchema,
    fixtures: priceErrors(),
    mutations: [
      del('noRates', ['error']),
      set('noRates', ['spend'], []),
      set('noRates', ['reason'], 'no-rates'),
    ],
  }),
  partialCase({
    name: 'AgentPriceRefusal',
    schema: AgentPriceRefusalPartialSchema,
    fixtures: priceErrors(),
    mutations: [set('noRates', ['ok'], true)],
  }),
  strictCase({
    name: 'AgentPriceItemRequest',
    schema: AgentPriceItemRequestSchema,
    fixtures: priceRequests(),
    mutations: [
      del('unidentified', ['purpose']),
      del('unidentified', ['itemText']),
      // Both forms refuse at the ask itself (the old wire's text, no member path): poe1-widening.test.ts holds
      // `errors.bothForms`; an added `item` is checked here by its kind.
      set('unidentified', ['item'], 'x'),
      set('unidentified', ['game'], 'poe3'),
      set(
        'unidentified',
        ['excludeListingIds'],
        Array.from({ length: 51 }, () => 'abc'),
      ),
      set('unidentified', ['itemTextFixture'], 'ring-rare.txt'),
    ],
  }),
  partialCase({
    name: 'AgentPriceItemRequest',
    schema: AgentPriceItemRequestPartialSchema,
    fixtures: priceRequests(),
    mutations: [set('unidentified', ['item'], 'x'), set('unidentified', ['item'], 7)],
  }),
  {
    name: 'AgentPriceItemAnswer',
    schema: AgentPriceItemAnswerSchema,
    parse: (raw) => parseAgentPriceItemAnswer(withoutShown(raw)),
    fixtures: pageAnswers(),
    mutations: [
      ...AGENT_PRICE_REQUIRED_MEMBERS.map((member) => del('ringExalted', [member])),
      set('ringExalted', ['form'], 'xml'),
      set('ringExalted', ['status'], 'bogus'),
      set('replayed', ['spend', 'searches'], 1),
      set('ringChaos', ['ageMinutes'], 5),
      set('ringExalted', ['thin'], true),
      set('ringDivine', ['band', 'low'], 12),
    ],
  },
  partialCase({
    name: 'AgentPriceItemAnswer',
    schema: AgentPriceItemAnswerPartialSchema,
    fixtures: priceAnswers(),
    mutations: [set('ringText', ['form'], 'xml'), set('ringText', ['shown'], {})],
  }),
  strictCase({
    name: 'AgentRatesAnswer',
    schema: AgentRatesAnswerSchema,
    fixtures: ratesAnswers(),
    mutations: [
      del('response', ['fetchedAt']),
      del('response', ['ratesFrom']),
      set('response', ['game'], 'poe1'),
      set('response', ['unit'], 'divine'),
      set('response', ['fetchedAt'], 'yesterday'),
      set('response', ['rates', 'Chaos Orb'], 1),
      set('response', ['rates', 'chaos'], -1),
      set('response', ['perDivine', 'chaos'], 0),
    ],
  }),
  partialCase({
    name: 'AgentRatesAnswer',
    schema: AgentRatesAnswerPartialSchema,
    fixtures: ratesAnswers(),
    mutations: [set('response', ['rates', 'chaos'], -1)],
  }),
  ...agentBuildSiteCases,
] as const;

/** The partial-view cases of AC28, by schema name. */
export const agentPartialCases = (): SchemaCase[] =>
  agentCases.filter((c) => c.name.endsWith('Partial'));
