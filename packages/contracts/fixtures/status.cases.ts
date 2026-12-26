// The status family's schema cases (S1 R25): the hand-written status/m1.json (a Status, a presence report and its two
// answers) and their mutation tables, plus status/m1-paused.json (m1 with a non-null paused). Every required R19
// member and every StoreHealth member has a delete row, and each strict level an unknown one.
import { parseWith } from '../src/common/parse.ts';
import {
  GamePresenceAnswerSchema,
  GamePresenceRefusalSchema,
  GamePresenceReportSchema,
  parseGamePresenceReport,
} from '../src/status/presence.ts';
import { parseStatus, StatusSchema } from '../src/status/status.ts';
import { parseStoreHealth, StoreHealthSchema } from '../src/status/store-health.ts';
import type { MutationRow, PathKey, SchemaCase } from './mutate.ts';
import { pluginsCases } from './plugins.cases.ts';

const M1 = 'packages/contracts/fixtures/status/m1.json';
const M1_PAUSED = 'packages/contracts/fixtures/status/m1-paused.json';

const deleteRow = (fixture: string, path: readonly PathKey[]): MutationRow => ({
  fixture,
  label: `delete ${path.join('.')}`,
  path,
  op: 'delete',
});

const unknownRow = (fixture: string, path: readonly PathKey[]): MutationRow => ({
  fixture,
  label: `unknown ${path.join('.')}`,
  path,
  op: 'set',
  value: 1,
});

/** Every required member R19 lists, by its path in m1's status. */
const requiredStatusPaths: readonly (readonly PathKey[])[] = [
  ['ok'],
  ['version'],
  ['revision'],
  ['protocol'],
  ['uptimeMs'],
  ['ready'],
  ['config'],
  ['config', 'port'],
  ['config', 'poe2League'],
  ['config', 'accountName'],
  ['session'],
  ['store'],
  ['modules'],
  ['modules', 0, 'name'],
  ['modules', 0, 'state'],
  ['modules', 0, 'error'],
  ['workers'],
  ['workers', 0, 'name'],
  ['workers', 0, 'game'],
  ['workers', 0, 'enabled'],
  ['workers', 0, 'lastTick'],
  ['workers', 0, 'nextTick'],
  ['workers', 0, 'lastOutcome'],
  ['workers', 0, 'consecutiveFailures'],
  ['workers', 0, 'standDownUntilMs'],
  ['workers', 0, 'degraded'],
  ['workers', 0, 'kind'],
  ['workers', 0, 'progress'],
  ['ninja'],
  ['budget'],
  ['paused'],
  ['game'],
  ['game', 'running'],
  ['game', 'reportedAtMs'],
  ['contracts'],
  ['contracts', 'violations'],
  ['contracts', 'violations', 'Trade2FetchAnswer', 'count'],
  ['contracts', 'violations', 'Trade2FetchAnswer', 'lastAtMs'],
  ['contracts', 'violations', 'Trade2FetchAnswer', 'lastPath'],
] as const;

/** One unknown member per strict level of m1's status. */
const unknownStatusPaths: readonly (readonly PathKey[])[] = [
  ['extra'],
  ['config', 'extra'],
  ['store', 'extra'],
  ['modules', 0, 'extra'],
  ['workers', 0, 'extra'],
  ['game', 'extra'],
  ['contracts', 'extra'],
  ['contracts', 'violations', 'Trade2FetchAnswer', 'extra'],
] as const;

/** Every StoreHealth member, by its path in m1's store. */
const storeHealthPaths: readonly (readonly PathKey[])[] = [
  ['writable'],
  ['lastWriteError'],
  ['queued'],
  ['rejected'],
  ['refusedOps'],
  ['tornTails'],
  ['unreadableLines'],
  ['longReads'],
  ['meta'],
  ['meta', 'stored'],
  ['meta', 'failed'],
  ['meta', 'lastError'],
  ['cleanStart'],
  ['quickCheck'],
  ['path'],
  ['bytes'],
  ['reachable'],
  ['checkedAtMs'],
  ['error'],
] as const;

export const statusCase: SchemaCase = {
  name: 'Status',
  schema: StatusSchema,
  parse: parseStatus,
  fixtures: [
    { file: `${M1}#/status`, label: 'm1' },
    { file: `${M1_PAUSED}#/status`, label: 'm1 paused' },
  ],
  mutations: [
    ...requiredStatusPaths.map((path) => deleteRow('m1', path)),
    ...unknownStatusPaths.map((path) => unknownRow('m1', path)),
    deleteRow('m1 paused', ['paused', 'reason']),
    deleteRow('m1 paused', ['paused', 'sinceMs']),
    unknownRow('m1 paused', ['paused', 'extra']),
    {
      fixture: 'm1 paused',
      label: 'paused reason one-sender',
      path: ['paused', 'reason'],
      op: 'set',
      value: 'one-sender',
    },
    {
      fixture: 'm1 paused',
      label: 'paused sinceMs 1.5',
      path: ['paused', 'sinceMs'],
      op: 'set',
      value: 1.5,
    },
    {
      fixture: 'm1',
      label: 'violations key Other with a valid count',
      path: ['contracts', 'violations', 'Other'],
      op: 'set',
      value: { count: 1, lastAtMs: 0, lastPath: '' },
    },
    { fixture: 'm1', label: 'protocol 2', path: ['protocol'], op: 'set', value: 2 },
    { fixture: 'm1', label: 'ok false', path: ['ok'], op: 'set', value: false },
    {
      fixture: 'm1',
      label: 'module state stopped',
      path: ['modules', 0, 'state'],
      op: 'set',
      value: 'stopped',
    },
    {
      fixture: 'm1',
      label: 'paused a bare reason',
      path: ['paused'],
      op: 'set',
      value: 'old-service-running',
    },
    { fixture: 'm1', label: 'agent a number', path: ['agent'], op: 'set', value: 1 },
    {
      fixture: 'm1',
      label: 'budget guard not-checked',
      path: ['budget', 'guard', 'verdict'],
      op: 'set',
      value: 'not-checked',
    },
  ],
} as const;

export const storeHealthCase: SchemaCase = {
  name: 'StoreHealth',
  schema: StoreHealthSchema,
  parse: parseStoreHealth,
  fixtures: [{ file: `${M1}#/status/store`, label: 'm1 store' }],
  mutations: [
    ...storeHealthPaths.map((path) => deleteRow('m1 store', path)),
    unknownRow('m1 store', ['meta', 'extra']),
    {
      fixture: 'm1 store',
      label: 'quickCheck running',
      path: ['quickCheck'],
      op: 'set',
      value: 'running',
    },
    { fixture: 'm1 store', label: 'bytes 1.5', path: ['bytes'], op: 'set', value: 1.5 },
  ],
} as const;

export const gamePresenceReportCase: SchemaCase = {
  name: 'GamePresenceReport',
  schema: GamePresenceReportSchema,
  parse: parseGamePresenceReport,
  fixtures: [{ file: `${M1}#/presence`, label: 'm1 presence' }],
  mutations: [
    {
      fixture: 'm1 presence',
      label: 'running "true"',
      path: ['running'],
      op: 'set',
      value: 'true',
    },
    unknownRow('m1 presence', ['extra']),
    { fixture: 'm1 presence', label: 'atMs 5.5', path: ['atMs'], op: 'set', value: 5.5 },
    { fixture: 'm1 presence', label: 'game poe3', path: ['game'], op: 'set', value: 'poe3' },
  ],
} as const;

export const gamePresenceAnswerCase: SchemaCase = {
  name: 'GamePresenceAnswer',
  schema: GamePresenceAnswerSchema,
  parse: (raw) => parseWith(GamePresenceAnswerSchema, 'GamePresenceAnswer', raw),
  fixtures: [{ file: `${M1}#/presenceAnswer`, label: 'm1 presence answer' }],
  mutations: [
    deleteRow('m1 presence answer', ['ok']),
    { fixture: 'm1 presence answer', label: 'ok false', path: ['ok'], op: 'set', value: false },
    unknownRow('m1 presence answer', ['extra']),
  ],
} as const;

export const gamePresenceRefusalCase: SchemaCase = {
  name: 'GamePresenceRefusal',
  schema: GamePresenceRefusalSchema,
  parse: (raw) => parseWith(GamePresenceRefusalSchema, 'GamePresenceRefusal', raw),
  fixtures: [{ file: `${M1}#/presenceRefusal`, label: 'm1 presence refusal' }],
  mutations: [
    deleteRow('m1 presence refusal', ['ok']),
    deleteRow('m1 presence refusal', ['error']),
    { fixture: 'm1 presence refusal', label: 'ok true', path: ['ok'], op: 'set', value: true },
    { fixture: 'm1 presence refusal', label: 'error 7', path: ['error'], op: 'set', value: 7 },
    unknownRow('m1 presence refusal', ['extra']),
  ],
} as const;

// S48 R11: GET /v1/plugins' rows, whose counts /status.plugins carries.
export const statusCases: readonly SchemaCase[] = [
  ...pluginsCases,
  statusCase,
  storeHealthCase,
  gamePresenceReportCase,
  gamePresenceAnswerCase,
  gamePresenceRefusalCase,
] as const;
