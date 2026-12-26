// Every SchemaCase of S1 (R25): the concatenation of every fixtures/*.cases.ts, plus the member cases of the exported
// building-block schemas (ids, amounts, enums, shared price members) that no family table names.
// A member case reads one member of a recorded fixture (from its parent object, so a scalar member has a mutable path)
// and parses it with its schema. Its issue paths are re-rooted under the member, so a row is checked at the fixture path.
import type { z } from 'zod';
import { ChaosSchema, DivineSchema, MoneySchema } from '../src/common/amounts.ts';
import {
  CurrencyIdSchema,
  FamilySchema,
  GameSchema,
  ItemHashSchema,
  LeagueIdSchema,
  ListingIdSchema,
  PrioritySchema,
  QueryIdSchema,
} from '../src/common/ids.ts';
import { parseWith } from '../src/common/parse.ts';
import { AgentPriceStatusSchema } from '../src/agent/price.ts';
import { AgentBuildSchema, AgentPurposeSchema } from '../src/agent/search.ts';
import {
  BandSchema,
  ChaosPriceSchema,
  FloorAskSchema,
  FloorSchema,
  FloorSubsetSchema,
  InfoBandSchema,
  PriceBasisSchema,
  PriceListingSchema,
  PriceStatusSchema,
  ProvisionalShownSchema,
  RatesFromSchema,
  RatesSchema,
  ShownSchema,
  SpendSchema,
  StackSchema,
  UniqueCandidatesSchema,
} from '../src/price/shared.ts';
import { NinjaExchangeTypeSchema } from '../src/ninja/exchange-type.ts';
import { AskIdSchema, PriceProgressSchema } from '../src/price/progress.ts';
import { PriceRefusalReasonSchema } from '../src/price/refusal.ts';
import { PriceStepSchema } from '../src/price/run.ts';
import { TradeStatusOptionSchema } from '../src/trade2/status-option.ts';
import { agentCases } from './agent.cases.ts';
import { agentM3dCases } from './agent-m3d.cases.ts';
import { bankCases } from './bank.cases.ts';
import { daemonDownCases } from './daemon-down.cases.ts';
import { errorCases } from './error.cases.ts';
import { jobsCases } from './jobs.cases.ts';
import { marketWatchCases } from './market-watch.cases.ts';
import type { MutationRow, PathKey, SchemaCase } from './mutate.ts';
import { ninjaCases } from './ninja.cases.ts';
import { ninjaPoe1Cases } from './ninja-poe1.cases.ts';
import { pobCases } from './pob.cases.ts';
import { priceAnswerCases } from './price-answer.cases.ts';
import { priceRefusalCases, priceRequestCases } from './price-request.cases.ts';
import { priceRunCases } from './price-run.cases.ts';
import { sellCases } from './sell.cases.ts';
import { stashCases } from './stash.cases.ts';
import { statusCases } from './status.cases.ts';
import { tradeCases } from './trade.cases.ts';
import { trade2DataCases } from './trade2-data.cases.ts';
import { trade2ExchangeCases } from './trade2-exchange.cases.ts';
import { trade2FetchCases } from './trade2-fetch.cases.ts';
import { trade2HistoryCases } from './trade2-history.cases.ts';
import { trade2SearchCases } from './trade2-search.cases.ts';
import { visionCases } from './vision.cases.ts';

const FIXTURES = 'packages/contracts/fixtures';
const RING = `${FIXTURES}/price/page-price-item-poe2.json#/cases/ringExalted/response`;
const STACK = `${FIXTURES}/price/page-price-item-poe2.json#/cases/currencyStack/response`;
const RUN_LISTINGS = `${FIXTURES}/price/run-ring.json#/listings`;
const GRANT = `${FIXTURES}/bank/grant-click.json#/request`;
const AGENT_REQUEST = `${FIXTURES}/agent/agent-trade-search.json#/request`;
const AGENT_LISTING = `${FIXTURES}/agent/agent-trade-search.json#/response/listings/0`;
const AGENT_PRICE = `${FIXTURES}/agent/agent-price-item-poe2.json#/cases/ringText/response`;
const SHARED = `${FIXTURES}/price/shared-members.json#`;
const SEARCH_STATUS = `${FIXTURES}/trade2/f/search-securable.json#/requestBody/query/status`;
const NINJA_PASS_OVERVIEW = `${FIXTURES}/ninja/pass.json#/overviews/0`;
const PROGRESS = `${FIXTURES}/price-progress/frames.json`;

/** The valid PriceProgress frames of S21 AC7, by label. */
export const PRICE_PROGRESS_FRAMES = ['searching', 'waiting', 'noSearch', 'largest'] as const;

const waiting = (row: Omit<MutationRow, 'fixture'>): MutationRow => ({
  fixture: 'waiting',
  ...row,
});

/** S21 AC7: the frames PriceProgressSchema accepts and the rows it refuses at their paths. */
export const priceProgressCases: readonly SchemaCase[] = [
  {
    name: 'PriceProgress',
    schema: PriceProgressSchema,
    parse: (raw) => parseWith(PriceProgressSchema, 'PriceProgress', raw),
    fixtures: PRICE_PROGRESS_FRAMES.map((label) => ({ file: `${PROGRESS}#/${label}`, label })),
    mutations: [
      waiting({ label: 'ask of 15', path: ['ask'], op: 'set', value: '0123456789abcde' }),
      waiting({ label: 'ask of 17', path: ['ask'], op: 'set', value: '0123456789abcdef0' }),
      waiting({ label: 'ask upper case', path: ['ask'], op: 'set', value: '0123456789ABCDEF' }),
      waiting({ label: 'n above of', path: ['search', 'n'], op: 'set', value: 6 }),
      waiting({ label: 'of 14', path: ['search', 'of'], op: 'set', value: 14 }),
      waiting({ label: 'negative ms', path: ['wait', 'ms'], op: 'set', value: -1 }),
      waiting({
        label: 'provisional with info',
        path: ['provisional', 'info'],
        op: 'set',
        value: { low: 1, high: 2, reason: 'x' },
      }),
      waiting({ label: 'extra member', path: ['itemText'], op: 'set', value: 'Rings' }),
    ],
  },
] as const;

type BadValue = { readonly at?: readonly PathKey[]; readonly value: unknown };

type MemberSpec = {
  readonly name: string;
  readonly schema: z.ZodType;
  readonly file: string;
  readonly key: PathKey;
  /** Each bad value is set at `at` under the member (the member itself when `at` is absent). */
  readonly bad: readonly BadValue[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const memberOf = (raw: unknown, key: PathKey): unknown => {
  if (Array.isArray(raw) && typeof key === 'number') {
    const items: readonly unknown[] = raw;
    return items[key];
  }
  return isRecord(raw) && typeof key === 'string' ? raw[key] : undefined;
};

const memberCase = (spec: MemberSpec): SchemaCase => ({
  name: spec.name,
  schema: spec.schema,
  parse: (raw) => {
    const parsed = parseWith(spec.schema, spec.name, memberOf(raw, spec.key));
    if (parsed.ok) {
      return parsed;
    }
    const issues = parsed.error.issues.map((issue) => ({
      ...issue,
      path: [spec.key, ...issue.path],
    }));
    return { ok: false, error: { ...parsed.error, issues } };
  },
  fixtures: [{ file: spec.file, label: 'member' }],
  mutations: spec.bad.map(({ at = [], value }): MutationRow => ({
    fixture: 'member',
    label: `${[spec.key, ...at].join('.')} ${JSON.stringify(value)}`,
    path: [spec.key, ...at],
    op: 'set',
    value,
  })),
});

const MEMBER_SPECS: readonly MemberSpec[] = [
  // Each entry: the schema, a fixture holding one of its values as `key`, and the values it must refuse there.
  { name: 'Game', schema: GameSchema, file: RING, key: 'game', bad: [{ value: 'POE2' }] },
  { name: 'LeagueId', schema: LeagueIdSchema, file: RING, key: 'league', bad: [{ value: '' }] },
  { name: 'QueryId', schema: QueryIdSchema, file: RING, key: 'queryId', bad: [{ value: '' }] },
  { name: 'Divine', schema: DivineSchema, file: RING, key: 'divine', bad: [{ value: -1 }] },
  {
    name: 'Chaos',
    schema: ChaosSchema,
    file: `${RING}/price`,
    key: 'amount',
    bad: [{ value: -1 }],
  },
  {
    name: 'ListingId',
    schema: ListingIdSchema,
    file: `${RUN_LISTINGS}/0`,
    key: 'id',
    bad: [{ value: 'not-an-id' }],
  },
  {
    name: 'CurrencyId',
    schema: CurrencyIdSchema,
    file: `${RUN_LISTINGS}/0`,
    key: 'currency',
    bad: [{ value: 'Chaos Orb' }],
  },
  {
    name: 'Money',
    schema: MoneySchema,
    file: AGENT_LISTING,
    key: 'price',
    bad: [
      { at: ['currency'], value: 'Chaos Orb' },
      { at: ['amount'], value: '50' },
    ],
  },
  { name: 'Family', schema: FamilySchema, file: GRANT, key: 'family', bad: [{ value: 'trade' }] },
  { name: 'Priority', schema: PrioritySchema, file: GRANT, key: 'priority', bad: [{ value: 'x' }] },
  {
    name: 'TradeStatusOption',
    schema: TradeStatusOptionSchema,
    file: SEARCH_STATUS,
    key: 'option',
    bad: [{ value: 'instant' }],
  },
  {
    name: 'PriceStatus',
    schema: PriceStatusSchema,
    file: RING,
    key: 'status',
    bad: [{ value: 'bogus' }],
  },
  { name: 'PriceBasis', schema: PriceBasisSchema, file: RING, key: 'basis', bad: [{ value: 'x' }] },
  {
    name: 'ChaosPrice',
    schema: ChaosPriceSchema,
    file: RING,
    key: 'price',
    bad: [
      { at: ['currency'], value: 'exalted' },
      { at: ['amount'], value: -1 },
    ],
  },
  { name: 'Band', schema: BandSchema, file: RING, key: 'band', bad: [{ at: ['low'], value: -1 }] },
  {
    name: 'Spend',
    schema: SpendSchema,
    file: RING,
    key: 'spend',
    bad: [
      { at: ['searches'], value: 15 },
      { at: ['fetches'], value: -1 },
    ],
  },
  {
    name: 'Rates',
    schema: RatesSchema,
    file: RING,
    key: 'rates',
    bad: [
      { at: ['divine'], value: 0 },
      { at: ['chaos'], value: 1 },
    ],
  },
  {
    name: 'RatesFrom',
    schema: RatesFromSchema,
    file: RING,
    key: 'ratesFrom',
    bad: [
      { at: ['bodySha256'], value: 'x' },
      { at: ['source'], value: 'live' },
    ],
  },
  {
    name: 'Shown',
    schema: ShownSchema,
    file: RING,
    key: 'shown',
    bad: [
      { at: ['unit'], value: 'mirror' },
      { at: ['price'], value: -1 },
    ],
  },
  {
    name: 'Stack',
    schema: StackSchema,
    file: STACK,
    key: 'stack',
    bad: [{ at: ['size'], value: 0 }],
  },
  {
    name: 'PriceListing',
    schema: PriceListingSchema,
    file: RUN_LISTINGS,
    key: 0,
    bad: [
      { at: ['chaos'], value: -1 },
      { at: ['online'], value: 'yes' },
    ],
  },
  {
    name: 'Floor',
    schema: FloorSchema,
    file: SHARED,
    key: 'floor',
    bad: [
      { at: ['asks', 0, 'currency'], value: 'Exalted Orb' },
      { at: ['subsets', 0, 'total'], value: -1 },
    ],
  },
  {
    name: 'FloorAsk',
    schema: FloorAskSchema,
    file: `${SHARED}/floor/asks`,
    key: 0,
    bad: [{ at: ['chaos'], value: -1 }],
  },
  {
    name: 'FloorSubset',
    schema: FloorSubsetSchema,
    file: `${SHARED}/floor/subsets`,
    key: 0,
    bad: [{ at: ['comparables'], value: 1.5 }],
  },
  {
    name: 'InfoBand',
    schema: InfoBandSchema,
    file: SHARED,
    key: 'info',
    bad: [{ at: ['reason'], value: 3 }],
  },
  {
    name: 'UniqueCandidates',
    schema: UniqueCandidatesSchema,
    file: SHARED,
    key: 'uniqueCandidates',
    bad: [{ value: [] }, { at: [0], value: 7 }],
  },
  {
    name: 'ItemHash',
    schema: ItemHashSchema,
    file: SHARED,
    key: 'itemHash',
    bad: [{ value: 'ABC' }],
  },
  {
    name: 'PriceRefusalReason',
    schema: PriceRefusalReasonSchema,
    file: SHARED,
    key: 'reason',
    bad: [{ value: 'paused' }],
  },
  {
    name: 'AgentPriceStatus',
    schema: AgentPriceStatusSchema,
    file: AGENT_PRICE,
    key: 'status',
    bad: [{ value: 'bogus' }],
  },
  {
    name: 'AgentPurpose',
    schema: AgentPurposeSchema,
    file: AGENT_REQUEST,
    key: 'purpose',
    bad: [{ value: '   ' }, { value: 'p'.repeat(501) }],
  },
  {
    name: 'AgentBuild',
    schema: AgentBuildSchema,
    file: AGENT_REQUEST,
    key: 'build',
    bad: [{ value: 'a\u0007b' }],
  },
  {
    name: 'NinjaExchangeType',
    schema: NinjaExchangeTypeSchema,
    file: NINJA_PASS_OVERVIEW,
    key: 'type',
    bad: [{ value: 'UniqueWeapon' }],
  },
  {
    name: 'PriceStep',
    schema: PriceStepSchema,
    file: `${FIXTURES}/price/run-ring.json#/steps`,
    key: 0,
    bad: [
      { at: ['index'], value: 0 },
      { at: ['extra'], value: 1 },
    ],
  },
  {
    name: 'ProvisionalShown',
    schema: ProvisionalShownSchema,
    file: `${PROGRESS}#/waiting`,
    key: 'provisional',
    bad: [
      { at: ['info'], value: { low: 1, high: 2, reason: 'x' } },
      { at: ['price'], value: -1 },
    ],
  },
  {
    name: 'AskId',
    schema: AskIdSchema,
    file: `${PROGRESS}#/searching`,
    key: 'ask',
    bad: [{ value: '0123456789abcde' }, { value: '0123456789ABCDEF' }],
  },
] as const;

/** The member cases of the building-block schemas, one per schema. */
export const memberCases = (): SchemaCase[] => MEMBER_SPECS.map(memberCase);

/** Every SchemaCase of the contracts package. */
export const allCases = (): SchemaCase[] => [
  ...trade2SearchCases,
  ...trade2FetchCases,
  ...trade2ExchangeCases,
  ...trade2HistoryCases,
  ...trade2DataCases,
  ...tradeCases,
  ...priceRequestCases,
  ...priceRefusalCases,
  ...priceRunCases,
  ...priceAnswerCases,
  ...priceProgressCases,
  ...daemonDownCases,
  ...bankCases,
  ...errorCases,
  ...statusCases,
  ...jobsCases,
  ...agentCases,
  ...agentM3dCases,
  ...ninjaCases,
  ...ninjaPoe1Cases,
  ...marketWatchCases,
  ...sellCases,
  ...stashCases,
  ...visionCases,
  ...pobCases,
  ...memberCases(),
];
