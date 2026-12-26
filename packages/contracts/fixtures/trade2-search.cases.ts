// Mutation tables (S1 R25) for Trade2SearchAnswer, TradeErrorBody and Trade2SearchBody over the scrubbed trade2 recordings.
import { parseWith } from '../src/common/parse.ts';
import { parseTradeErrorBody, TradeErrorBodySchema } from '../src/trade2/error-body.ts';
import { parseTrade2Search, Trade2SearchAnswerSchema } from '../src/trade2/search.ts';
import { Trade2SearchBodySchema } from '../src/trade2/search-body.ts';
import type { SchemaCase } from './mutate.ts';

const TRADE2 = 'packages/contracts/fixtures/trade2';

// A 101st listing id, appended one past the recorded 100.
const EXTRA_ID = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';

export const trade2SearchAnswerCase: SchemaCase = {
  name: 'Trade2SearchAnswer',
  schema: Trade2SearchAnswerSchema,
  parse: parseTrade2Search,
  fixtures: [
    { file: `${TRADE2}/f/search-securable.json#/body`, label: 'search-securable' },
    { file: `${TRADE2}/f/search-online.json#/body`, label: 'search-online' },
    { file: `${TRADE2}/b1.json#/body`, label: 'b1' },
    { file: `${TRADE2}/r3.json#/body`, label: 'r3' },
  ],
  mutations: [
    { fixture: 'b1', label: 'delete id', path: ['id'], op: 'delete' },
    { fixture: 'b1', label: 'result an object', path: ['result'], op: 'set', value: { a: 1 } },
    { fixture: 'b1', label: '101 ids', path: ['result', 100], op: 'set', value: EXTRA_ID },
    {
      fixture: 'b1',
      label: 'listing id with a dash',
      path: ['result', 0],
      op: 'set',
      value: 'a-b',
    },
    { fixture: 'b1', label: 'total -1', path: ['total'], op: 'set', value: -1 },
    { fixture: 'b1', label: 'total 1.5', path: ['total'], op: 'set', value: 1.5 },
    { fixture: 'b1', label: 'complexity a string', path: ['complexity'], op: 'set', value: '3' },
    { fixture: 'b1', label: 'inexact a string', path: ['inexact'], op: 'set', value: 'true' },
  ],
} as const;

export const tradeErrorBodyCase: SchemaCase = {
  name: 'TradeErrorBody',
  schema: TradeErrorBodySchema,
  parse: parseTradeErrorBody,
  fixtures: [
    { file: `${TRADE2}/r6.json#/body`, label: 'r6' },
    { file: `${TRADE2}/f/search-bogus34f.json#/body`, label: 'search-bogus34f' },
  ],
  mutations: [
    { fixture: 'r6', label: 'delete error', path: ['error'], op: 'delete' },
    { fixture: 'r6', label: 'error a string', path: ['error'], op: 'set', value: 'x' },
    { fixture: 'r6', label: 'error null', path: ['error'], op: 'set', value: null },
    { fixture: 'r6', label: 'error an array', path: ['error'], op: 'set', value: [2] },
  ],
} as const;

export const trade2SearchBodyCase: SchemaCase = {
  name: 'Trade2SearchBody',
  schema: Trade2SearchBodySchema,
  parse: (raw) => parseWith(Trade2SearchBodySchema, 'Trade2SearchBody', raw),
  fixtures: [
    { file: `${TRADE2}/f/search-securable.json#/requestBody`, label: 'search-securable' },
    { file: `${TRADE2}/r3.json#/requestBody`, label: 'r3' },
    {
      file: 'packages/contracts/fixtures/agent/agent-trade-search.json#/request/query',
      label: 'agent stats and filters',
    },
  ],
  mutations: [
    {
      fixture: 'search-securable',
      label: 'status any',
      path: ['query', 'status', 'option'],
      op: 'set',
      value: 'any',
    },
    {
      fixture: 'search-securable',
      label: 'status online',
      path: ['query', 'status', 'option'],
      op: 'set',
      value: 'online',
    },
    {
      fixture: 'search-securable',
      label: 'sort desc',
      path: ['sort', 'price'],
      op: 'set',
      value: 'desc',
    },
    {
      fixture: 'search-securable',
      label: 'delete status',
      path: ['query', 'status'],
      op: 'delete',
    },
    { fixture: 'search-securable', label: 'delete sort', path: ['sort'], op: 'delete' },
    { fixture: 'search-securable', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    {
      fixture: 'search-securable',
      label: 'type a number',
      path: ['query', 'type'],
      op: 'set',
      value: 1,
    },
  ],
} as const;

/** Every trade2 search case, read by the case-coverage test (Task 13). */
export const trade2SearchCases: readonly SchemaCase[] = [
  trade2SearchAnswerCase,
  tradeErrorBodyCase,
  trade2SearchBodyCase,
] as const;
