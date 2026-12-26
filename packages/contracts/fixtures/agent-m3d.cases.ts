// The schema cases of the character, builds, ninja and item filter doors: the scrubbed copies of the old PoB client's apt-agent-*.json,
// each schema over its asks, answers and error bodies, with its mutation rows.
import {
  AgentBuildsAnswerPartialSchema,
  AgentBuildsAnswerSchema,
  AgentBuildsQuerySchema,
  AgentBuildsSummaryAnswerPartialSchema,
  AgentBuildsSummaryAnswerSchema,
} from '../src/agent/builds.ts';
import {
  AgentCharacterAnswerPartialSchema,
  AgentCharacterAnswerSchema,
  AgentCharacterPoe2AnswerPartialSchema,
  AgentCharacterPoe2AnswerSchema,
  AgentCharacterQuerySchema,
  AgentCharactersAnswerPartialSchema,
  AgentCharactersAnswerSchema,
  AgentCharactersQuerySchema,
} from '../src/agent/characters.ts';
import {
  AgentItemFiltersAnswerPartialSchema,
  AgentItemFiltersAnswerSchema,
  AgentItemFiltersRequestPartialSchema,
  AgentItemFiltersRequestSchema,
} from '../src/agent/item-filters.ts';
import {
  AgentNinjaPricesAnswerPartialSchema,
  AgentNinjaPricesAnswerSchema,
  AgentNinjaPricesPoe2AnswerPartialSchema,
  AgentNinjaPricesPoe2AnswerSchema,
  AgentNinjaPricesRequestPartialSchema,
  AgentNinjaPricesRequestSchema,
} from '../src/agent/ninja.ts';
import {
  AgentRatesPoe1AnswerPartialSchema,
  AgentRatesPoe1AnswerSchema,
} from '../src/agent/rates.ts';
import { AgentPriceRefusalSchema, AgentRefusalSchema } from '../src/agent/refusal.ts';
import { AgentStatusV1PartialSchema, AgentStatusV1Schema } from '../src/agent/status-v1.ts';
import {
  AgentPriceItemAnswerPoe1PartialSchema,
  AgentPriceItemAnswerPoe1Schema,
  AgentPriceItemRequestPartialSchema,
  AgentPriceItemRequestSchema,
} from '../src/agent/price.ts';
import {
  AGENT,
  FIXTURES,
  at,
  dropAt,
  setAt,
  commentFree,
  casePair,
  buildsQueryParse,
  poe2CharacterParse,
  statusV1Parse,
  BUILDS_LISTS,
  groupMembers,
  allOf,
  only,
  isAnswer,
  isRefusal,
  membersCase,
  PRICE_ASKS,
  CASE_ASKS,
  CASE_ANSWERS,
  ERROR_BODIES,
  ITEM_FILES,
  PRICE_ITEM,
  POE1_ITEM_FILE,
  POE2_ITEM_FILE,
  PRICE_FILE,
} from './agent-m3d-parse.ts';
import type { SchemaCase } from './mutate.ts';

/** Those cases: each schema over its scrubbed fixture's asks, answers and error bodies, and its mutation rows. */
export const agentM3dCases: readonly SchemaCase[] = [
  membersCase({
    name: 'AgentPriceItemRequest',
    schema: AgentPriceItemRequestSchema,
    pick: PRICE_ASKS,
    files: PRICE_ITEM,
    mutations: [
      dropAt(PRICE_FILE, ['cases', 'jsonItem', 'requests', 0, 'purpose']),
      setAt(PRICE_FILE, ['cases', 'jsonItem', 'requests', 0, 'item'], 'Rift Spiral'),
      setAt(PRICE_FILE, ['cases', 'jsonItem', 'requests', 0, 'game'], 'poe3'),
      setAt(PRICE_FILE, ['cases', 'jsonItem', 'requests', 0, 'league'], 'Allflame'),
      setAt(PRICE_FILE, ['cases', 'jsonItem', 'requests', 0, 'excludeListingIds'], []),
      setAt(PRICE_FILE, ['cases', 'itemText', 'requests', 0, 'itemText'], 7),
    ],
  }),
  membersCase({
    name: 'AgentPriceItemRequestPartial',
    schema: AgentPriceItemRequestPartialSchema,
    pick: PRICE_ASKS,
    files: PRICE_ITEM,
    mutations: [
      setAt(PRICE_FILE, ['cases', 'jsonItem', 'requests', 0, 'item'], 7),
      setAt(PRICE_FILE, ['cases', 'jsonItem', 'requests', 0, 'hash'], 'x'),
    ],
  }),
  membersCase({
    name: 'AgentPriceItemAnswerPoe1',
    schema: AgentPriceItemAnswerPoe1Schema,
    pick: only(groupMembers('cases', 'response'), isAnswer),
    files: PRICE_ITEM,
    mutations: [
      setAt(PRICE_FILE, ['cases', 'jsonItem', 'response', 'game'], 'poe1'),
      setAt(PRICE_FILE, ['cases', 'jsonItem', 'response', 'form'], 'json'),
      dropAt(PRICE_FILE, ['cases', 'jsonItem', 'response', 'warnings']),
      setAt(PRICE_FILE, ['cases', 'jsonItem', 'response', 'rates'], { divine: 200 }),
      setAt(PRICE_FILE, ['cases', 'floor', 'response', 'floor', 'low'], 100),
      setAt(PRICE_FILE, ['cases', 'replay', 'response', 'spend', 'searches'], 1),
    ],
  }),
  membersCase({
    name: 'AgentPriceItemAnswerPoe1Partial',
    schema: AgentPriceItemAnswerPoe1PartialSchema,
    pick: only(groupMembers('cases', 'response'), isAnswer),
    files: PRICE_ITEM,
    mutations: [setAt(PRICE_FILE, ['cases', 'jsonItem', 'response', 'form'], 'json')],
  }),
  membersCase({
    name: 'AgentPriceRefusal',
    schema: AgentPriceRefusalSchema,
    pick: allOf(only(groupMembers('cases', 'response'), isRefusal), ERROR_BODIES),
    files: PRICE_ITEM,
    mutations: [
      dropAt(PRICE_FILE, ['cases', 'budgetInsideTheRun', 'response', 'retryAfterSec']),
      setAt(PRICE_FILE, ['cases', 'sessionRefused', 'response', 'blocked'], { family: 'x' }),
    ],
  }),
  ...casePair({
    name: 'AgentNinjaPricesRequest',
    schema: AgentNinjaPricesRequestSchema,
    partial: AgentNinjaPricesRequestPartialSchema,
    fixtures: [
      ...at('agent-ninja-prices.json', ['/request', '/spike/request']),
      ...at('agent-ninja-prices-poe2.json', ['/request']),
    ],
    mutations: [
      setAt('/request', ['items', 0, 'kind'], 'armour'),
      setAt('/request', ['league'], 'Standard'),
      setAt('/request', ['items'], []),
      setAt('/spike/request', ['items', 0, 'key'], 'k'.repeat(501)),
    ],
    partialMutations: [setAt('/request', ['items'], [])],
  }),
  ...casePair({
    name: 'AgentNinjaPricesAnswer',
    schema: AgentNinjaPricesAnswerSchema,
    partial: AgentNinjaPricesAnswerPartialSchema,
    fixtures: at('agent-ninja-prices.json', ['/response', '/spike/response']),
    mutations: [
      setAt('/response', ['prices', 0, 'match'], 'fuzzy'),
      setAt('/response', ['prices', 0, 'listingCount'], 3),
      setAt('/response', ['game'], 'poe1'),
      setAt('/response', ['fetchedAt'], 'yesterday'),
    ],
    partialMutations: [setAt('/response', ['ok'], false)],
  }),
  ...casePair({
    name: 'AgentNinjaPricesPoe2Answer',
    schema: AgentNinjaPricesPoe2AnswerSchema,
    partial: AgentNinjaPricesPoe2AnswerPartialSchema,
    fixtures: at('agent-ninja-prices-poe2.json', ['/response']),
    mutations: [
      setAt('/response', ['unit'], 'chaos'),
      setAt('/response', ['prices', 0, 'exalted'], -1),
      dropAt('/response', ['perDivine']),
    ],
    partialMutations: [setAt('/response', ['unit'], 'chaos')],
  }),
  membersCase({
    name: 'AgentRefusal',
    schema: AgentRefusalSchema,
    pick: ERROR_BODIES,
    files: [
      'agent-ninja-prices.json',
      ...ITEM_FILES,
      'agent-character.json',
      'agent-character-poe2.json',
      'agent-builds.json',
    ],
    mutations: [
      dropAt('agent-character.json', ['errors', 'cap', 'body', 'retryAfterSec']),
      dropAt('agent-ninja-prices.json', ['errors', 'unauthorized', 'body', 'error']),
      setAt('agent-builds.json', ['errors', 'noArchive', 'response', 'spend'], {
        searches: 0,
        fetches: 0,
      }),
    ],
  }),
  membersCase({
    name: 'AgentItemFiltersRequest',
    schema: AgentItemFiltersRequestSchema,
    pick: CASE_ASKS,
    files: ITEM_FILES,
    mutations: [
      setAt(POE1_ITEM_FILE, ['cases', 'variantUnique', 'request', 'rarity'], 'legendary'),
      setAt(
        POE1_ITEM_FILE,
        ['cases', 'variantUnique', 'request', 'mods', 'implicit', 0],
        Array(17).fill('x'),
      ),
      setAt(POE1_ITEM_FILE, ['cases', 'variantUnique', 'request', 'mods', 'rune'], [['x']]),
      setAt(POE2_ITEM_FILE, ['cases', 'crossbowEveryKind', 'request', 'synthesised'], true),
      setAt(POE2_ITEM_FILE, ['cases', 'crossbowEveryKind', 'request', 'game'], 'POE2'),
    ],
  }),
  membersCase({
    name: 'AgentItemFiltersRequestPartial',
    schema: AgentItemFiltersRequestPartialSchema,
    pick: CASE_ASKS,
    files: ITEM_FILES,
    mutations: [
      setAt(POE1_ITEM_FILE, ['cases', 'variantUnique', 'request', 'rarity'], 'legendary'),
    ],
  }),
  membersCase({
    name: 'AgentItemFiltersAnswer',
    schema: AgentItemFiltersAnswerSchema,
    pick: CASE_ANSWERS,
    files: ITEM_FILES,
    mutations: [
      setAt(POE1_ITEM_FILE, ['cases', 'advancedOnlyLine', 'response', 'stats', 0, 'kind'], 'x'),
      setAt(POE1_ITEM_FILE, ['cases', 'variantUnique', 'response', 'game'], 'poe1'),
      setAt(
        POE1_ITEM_FILE,
        ['cases', 'advancedOnlyLine', 'response', 'stats', 0, 'filters', 0, 'value', 'option'],
        1,
      ),
      dropAt(POE1_ITEM_FILE, ['emptyStats', 'response', 'unmapped', 0, 'line']),
      setAt(POE1_ITEM_FILE, ['emptyStats', 'response', 'unmapped', 0, 'reason'], 'guessed'),
    ],
  }),
  membersCase({
    name: 'AgentItemFiltersAnswerPartial',
    schema: AgentItemFiltersAnswerPartialSchema,
    pick: CASE_ANSWERS,
    files: ITEM_FILES,
    mutations: [setAt(POE1_ITEM_FILE, ['cases', 'variantUnique', 'response', 'ok'], false)],
  }),
  {
    name: 'AgentCharactersQuery',
    schema: AgentCharactersQuerySchema,
    parse: commentFree(AgentCharactersQuerySchema, 'AgentCharactersQuery'),
    fixtures: [
      ...at('agent-character.json', ['/listRequest']),
      ...at('agent-character-poe2.json', ['/listRequest']),
    ],
    mutations: [
      setAt('/listRequest', ['maxAgeMinutes'], '1441'),
      setAt('/listRequest', ['league'], 'Standard'),
      setAt('/listRequest', ['account'], 'a'.repeat(501)),
    ],
  },
  {
    name: 'AgentCharacterQuery',
    schema: AgentCharacterQuerySchema,
    parse: commentFree(AgentCharacterQuerySchema, 'AgentCharacterQuery'),
    fixtures: [
      ...at('agent-character.json', ['/request']),
      ...at('agent-character-poe2.json', ['/request']),
    ],
    mutations: [
      dropAt('/request', ['name']),
      setAt('/request', ['name'], 'a\u0007b'),
      setAt('/request', ['game'], 'poe3'),
    ],
  },
  ...casePair({
    name: 'AgentCharactersAnswer',
    schema: AgentCharactersAnswerSchema,
    partial: AgentCharactersAnswerPartialSchema,
    fixtures: [
      ...at('agent-character.json', ['/listResponse']),
      ...at('agent-character-poe2.json', ['/listResponse']),
    ],
    mutations: [
      setAt('/listResponse', ['characters', 0, 'level'], 0),
      dropAt('/listResponse', ['fetchedAt']),
      setAt('/listResponse', ['game'], 'poe1'),
    ],
    partialMutations: [setAt('/listResponse', ['cached'], 'no')],
  }),
  ...casePair({
    name: 'AgentCharacterAnswer',
    schema: AgentCharacterAnswerSchema,
    partial: AgentCharacterAnswerPartialSchema,
    fixtures: at('agent-character.json', ['/response', '/cachedResponse']),
    mutations: [
      setAt('/response', ['game'], 'poe1'),
      dropAt('/response', ['passives']),
      setAt('/cachedResponse', ['ageMinutes'], -1),
    ],
    partialMutations: [setAt('/response', ['items'], [])],
  }),
  {
    name: 'AgentCharacterPoe2Answer',
    schema: AgentCharacterPoe2AnswerSchema,
    parse: poe2CharacterParse(AgentCharacterPoe2AnswerSchema, 'AgentCharacterPoe2Answer'),
    fixtures: [{ file: `${AGENT}/agent-character-poe2.json#`, label: 'file' }],
    mutations: [
      setAt('file', ['response', 'game'], 'poe1'),
      dropAt('file', ['response', 'body']),
      setAt('file', ['response', 'items'], {}),
    ],
  },
  {
    name: 'AgentCharacterPoe2AnswerPartial',
    schema: AgentCharacterPoe2AnswerPartialSchema,
    parse: poe2CharacterParse(
      AgentCharacterPoe2AnswerPartialSchema,
      'AgentCharacterPoe2AnswerPartial',
    ),
    fixtures: [{ file: `${AGENT}/agent-character-poe2.json#`, label: 'file' }],
    mutations: [setAt('file', ['response', 'cached'], 'yes')],
  },
  {
    name: 'AgentCharacterPoe2AnswerPartial',
    schema: AgentCharacterPoe2AnswerPartialSchema,
    parse: commentFree(AgentCharacterPoe2AnswerPartialSchema, 'AgentCharacterPoe2AnswerPartial'),
    fixtures: at('agent-character-poe2.json', ['/cachedResponse']),
    mutations: [setAt('/cachedResponse', ['ageMinutes'], -1)],
  },
  {
    name: 'AgentBuildsQuery',
    schema: AgentBuildsQuerySchema,
    parse: buildsQueryParse,
    fixtures: [
      { file: `${AGENT}/agent-builds.json#`, label: 'file' },
      ...at('agent-builds.json', ['/errors/noArchive']),
    ],
    mutations: [
      setAt('file', ['accountRequest'], '?game=poe2&limit=501'),
      setAt('file', ['levelRequest'], '?game=poe2&minLevel=0'),
      setAt('file', ['request'], '?game=poe2&league=Standard'),
      setAt('/errors/noArchive', ['request'], ''),
    ],
  },
  ...casePair({
    name: 'AgentBuildsAnswer',
    schema: AgentBuildsAnswerSchema,
    partial: AgentBuildsAnswerPartialSchema,
    fixtures: at(
      'agent-builds.json',
      BUILDS_LISTS.map((l) => `/${l}`),
    ),
    mutations: [
      setAt('/response', ['rows', 0, 'pob'], 'eNp'),
      dropAt('/pobResponse', ['rows', 0, 'pob']),
      setAt('/response', ['limit'], 501),
      setAt('/response', ['rows', 0, 'asOf'], 'yesterday'),
    ],
    partialMutations: [setAt('/response', ['ok'], false)],
  }),
  ...casePair({
    name: 'AgentBuildsSummaryAnswer',
    schema: AgentBuildsSummaryAnswerSchema,
    partial: AgentBuildsSummaryAnswerPartialSchema,
    fixtures: at('agent-builds.json', ['/summaryResponse', '/emptySummaryResponse']),
    mutations: [
      setAt('/summaryResponse', ['snapshot', 'ok'], 'yes'),
      setAt('/summaryResponse', ['latestRun', 'league'], ''),
      setAt('/summaryResponse', ['classes', 0, 'characters'], -1),
    ],
    partialMutations: [setAt('/summaryResponse', ['ok'], false)],
  }),
  ...casePair({
    name: 'AgentRatesPoe1Answer',
    schema: AgentRatesPoe1AnswerSchema,
    partial: AgentRatesPoe1AnswerPartialSchema,
    fixtures: at('agent-trade-search.json', ['/ratesResponse']),
    mutations: [
      setAt('/ratesResponse', ['game'], 'poe1'),
      setAt('/ratesResponse', ['rates', 'Chaos Orb'], 1),
      dropAt('/ratesResponse', ['fetchedAt']),
    ],
    partialMutations: [setAt('/ratesResponse', ['ok'], false)],
  }),
  {
    name: 'AgentStatusV1',
    schema: AgentStatusV1Schema,
    parse: statusV1Parse(AgentStatusV1Schema, 'AgentStatusV1'),
    fixtures: [{ file: `${FIXTURES}/status/m1.json#/status`, label: 'm1' }],
    mutations: [
      setAt('m1', ['config', 'league'], 7),
      setAt('m1', ['agent'], 'x'),
      setAt('m1', ['config', 'poe2League'], 7),
      setAt('m1', ['egress'], []),
    ],
  },
  {
    name: 'AgentStatusV1Partial',
    schema: AgentStatusV1PartialSchema,
    parse: statusV1Parse(AgentStatusV1PartialSchema, 'AgentStatusV1Partial'),
    fixtures: [{ file: `${FIXTURES}/status/m1.json#/status`, label: 'm1' }],
    mutations: [setAt('m1', ['agent'], 'x')],
  },
] as const;
