// The bank family's schema cases (S1 R25): the hand-written status and route fixtures and their mutation tables.
import { BankIdentitiesAnswerSchema } from '../src/bank/identities.ts';
import {
  BankGrantAnswerSchema,
  BankGrantRequestSchema,
  BankObserveAnswerSchema,
  BankObserveRequestSchema,
  BankRouteRefusalSchema,
  parseBankGrantAnswer,
  parseBankGrantRequest,
  parseBankObserveAnswer,
  parseBankObserveRequest,
  parseBankRouteRefusal,
} from '../src/bank/routes.ts';
import {
  BankFamilyStatusSchema,
  BankIncidentV1Schema,
  BankStatusSchema,
  MAX_BANK_INCIDENTS,
  parseBankIncidentV1,
  parseBankStatus,
} from '../src/bank/status.ts';
import { parseWith } from '../src/common/parse.ts';
import type { SchemaCase } from './mutate.ts';

const BANK_M1 = 'packages/contracts/fixtures/status/bank-m1.json';
const OBSERVE_429 = 'packages/contracts/fixtures/bank/observe-429.json';
const GRANT_CLICK = 'packages/contracts/fixtures/bank/grant-click.json';

const incident = {
  tsMs: 1789990000000,
  kind: '429',
  family: 'search',
  origin: 'agent',
  gateSec: 60,
  strikes: 1,
  traceId: 'trace-0001',
} as const;

export const bankStatusCase: SchemaCase = {
  name: 'BankStatus',
  schema: BankStatusSchema,
  parse: parseBankStatus,
  fixtures: [{ file: BANK_M1, label: 'bank-m1' }],
  mutations: [
    {
      fixture: 'bank-m1',
      label: 'family trade',
      path: ['families', 'trade'],
      op: 'set',
      value: {
        windows: [],
        queued: 0,
        gatedMs: 0,
        spend: {},
        tooManyRequests: 0,
        foreignSpend: 0,
        nextSlotMs: 0,
      },
    },
    {
      fixture: 'bank-m1',
      label: '51 incidents',
      path: ['incidents'],
      op: 'set',
      value: Array.from({ length: MAX_BANK_INCIDENTS + 1 }, () => incident),
    },
    {
      fixture: 'bank-m1',
      label: 'incidents oldest first',
      path: ['incidents'],
      op: 'set',
      value: [incident, { ...incident, tsMs: incident.tsMs + 1 }],
    },
    {
      fixture: 'bank-m1',
      label: 'incident without traceId',
      path: ['incidents', 0, 'traceId'],
      op: 'delete',
    },
    {
      fixture: 'bank-m1',
      label: 'guard not-checked',
      path: ['guard', 'verdict'],
      op: 'set',
      value: 'not-checked',
    },
  ],
} as const;

export const bankFamilyStatusCase: SchemaCase = {
  name: 'BankFamilyStatus',
  schema: BankFamilyStatusSchema,
  parse: (raw) => parseWith(BankFamilyStatusSchema, 'BankFamilyStatus', raw),
  fixtures: [{ file: `${BANK_M1}#/families/search`, label: 'bank-m1 search' }],
  mutations: [
    {
      fixture: 'bank-m1 search',
      label: 'window without rule',
      path: ['windows', 0, 'rule'],
      op: 'delete',
    },
    {
      fixture: 'bank-m1 search',
      label: 'spend 1.5',
      path: ['spend', 'agent'],
      op: 'set',
      value: 1.5,
    },
  ],
} as const;

export const bankIncidentV1Case: SchemaCase = {
  name: 'BankIncidentV1',
  schema: BankIncidentV1Schema,
  parse: parseBankIncidentV1,
  fixtures: [{ file: `${BANK_M1}#/incidents/0`, label: 'bank-m1 incident' }],
  mutations: [
    { fixture: 'bank-m1 incident', label: 'kind 500', path: ['kind'], op: 'set', value: '500' },
    {
      fixture: 'bank-m1 incident',
      label: 'family trade',
      path: ['family'],
      op: 'set',
      value: 'trade',
    },
  ],
} as const;

export const bankObserveRequestCase: SchemaCase = {
  name: 'BankObserveRequest',
  schema: BankObserveRequestSchema,
  parse: parseBankObserveRequest,
  fixtures: [{ file: `${OBSERVE_429}#/request`, label: 'observe-429' }],
  mutations: [
    { fixture: 'observe-429', label: 'headers null', path: ['headers'], op: 'set', value: null },
    { fixture: 'observe-429', label: 'family trade', path: ['family'], op: 'set', value: 'trade' },
    { fixture: 'observe-429', label: 'status 429.5', path: ['status'], op: 'set', value: 429.5 },
    { fixture: 'observe-429', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
  ],
} as const;

export const bankObserveAnswerCase: SchemaCase = {
  name: 'BankObserveAnswer',
  schema: BankObserveAnswerSchema,
  parse: parseBankObserveAnswer,
  fixtures: [{ file: `${OBSERVE_429}#/answer`, label: 'observe-429 answer' }],
  mutations: [
    { fixture: 'observe-429 answer', label: 'burned -1', path: ['burned'], op: 'set', value: -1 },
    {
      fixture: 'observe-429 answer',
      label: 'observed unknown member',
      path: ['extra'],
      op: 'set',
      value: 0,
    },
  ],
} as const;

export const bankGrantRequestCase: SchemaCase = {
  name: 'BankGrantRequest',
  schema: BankGrantRequestSchema,
  parse: parseBankGrantRequest,
  fixtures: [{ file: `${GRANT_CLICK}#/request`, label: 'grant-click' }],
  mutations: [
    {
      fixture: 'grant-click',
      label: 'priority agent',
      path: ['priority'],
      op: 'set',
      value: 'agent',
    },
    { fixture: 'grant-click', label: 'family trade', path: ['family'], op: 'set', value: 'trade' },
    { fixture: 'grant-click', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
  ],
} as const;

export const bankGrantAnswerCase: SchemaCase = {
  name: 'BankGrantAnswer',
  schema: BankGrantAnswerSchema,
  parse: parseBankGrantAnswer,
  fixtures: [{ file: `${GRANT_CLICK}#/answer`, label: 'grant-click answer' }],
  mutations: [
    { fixture: 'grant-click answer', label: 'waitMs -1', path: ['waitMs'], op: 'set', value: -1 },
    {
      fixture: 'grant-click answer',
      label: 'granted unknown member',
      path: ['extra'],
      op: 'set',
      value: 0,
    },
  ],
} as const;

export const bankRouteRefusalCase: SchemaCase = {
  name: 'BankRouteRefusal',
  schema: BankRouteRefusalSchema,
  parse: parseBankRouteRefusal,
  fixtures: [{ file: `${GRANT_CLICK}#/refusal`, label: 'grant-click refusal' }],
  mutations: [
    {
      fixture: 'grant-click refusal',
      label: 'error other',
      path: ['error'],
      op: 'set',
      value: 'other',
    },
    { fixture: 'grant-click refusal', label: 'ok true', path: ['ok'], op: 'set', value: true },
  ],
} as const;

/** S27 R12: the identities answer with the own identity alone and with two of a local module. */
const bankIdentitiesCase: SchemaCase = {
  name: 'BankIdentitiesAnswer',
  schema: BankIdentitiesAnswerSchema,
  parse: (raw) => parseWith(BankIdentitiesAnswerSchema, 'BankIdentitiesAnswer', raw),
  fixtures: [
    { file: 'packages/contracts/fixtures/bank/identities-one.json', label: 'one' },
    { file: 'packages/contracts/fixtures/bank/identities-three.json', label: 'three' },
  ],
  mutations: [
    {
      fixture: 'three',
      label: 'exit address',
      path: ['identities', 1, 'address'],
      op: 'set',
      value: '192.0.2.7',
    },
    {
      fixture: 'three',
      label: 'verdict not-running',
      path: ['identities', 1, 'verdict'],
      op: 'set',
      value: 'not-running',
    },
    {
      fixture: 'three',
      label: 'state starting',
      path: ['modules', 0, 'state'],
      op: 'set',
      value: 'starting',
    },
    { fixture: 'one', label: 'no bank', path: ['identities', 0, 'bank'], op: 'delete' },
  ],
} as const;

export const bankCases: readonly SchemaCase[] = [
  bankStatusCase,
  bankFamilyStatusCase,
  bankIncidentV1Case,
  bankObserveRequestCase,
  bankObserveAnswerCase,
  bankGrantRequestCase,
  bankGrantAnswerCase,
  bankRouteRefusalCase,
  bankIdentitiesCase,
] as const;
