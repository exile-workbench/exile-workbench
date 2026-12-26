// Mutation tables for Trade2ExchangeAnswer and Trade2LeaguesAnswer over the scrubbed trade2 recordings.
import { parseTrade2Exchange, Trade2ExchangeAnswerSchema } from '../src/trade2/exchange.ts';
import { parseTrade2Leagues, Trade2LeaguesAnswerSchema } from '../src/trade2/leagues.ts';
import type { SchemaCase } from './mutate.ts';

const TRADE2 = 'packages/contracts/fixtures/trade2';

// The first result key of a recorded exchange answer (scrubbed), the entry every row edits.
const KEY = '845088dce0a8372112d69a3938df014a4c2ffb666b3b06e7307715';

export const trade2ExchangeAnswerCase: SchemaCase = {
  name: 'Trade2ExchangeAnswer',
  schema: Trade2ExchangeAnswerSchema,
  parse: parseTrade2Exchange,
  fixtures: [{ file: `${TRADE2}/r9-E2.json#/body`, label: 'r9-E2' }],
  mutations: [
    {
      fixture: 'r9-E2',
      label: 'stock "1"',
      path: ['result', KEY, 'listing', 'offers', 0, 'item', 'stock'],
      op: 'set',
      value: '1',
    },
    {
      fixture: 'r9-E2',
      label: 'result an array',
      path: ['result'],
      op: 'set',
      value: [{ id: 'a1', item: null, listing: { offers: [] } }],
    },
    { fixture: 'r9-E2', label: 'delete id', path: ['id'], op: 'delete' },
    {
      fixture: 'r9-E2',
      label: 'indexed without an offset',
      path: ['result', KEY, 'listing', 'indexed'],
      op: 'set',
      value: '2026-10-16T14:08:57',
    },
    {
      fixture: 'r9-E2',
      label: 'offer currency upper-case',
      path: ['result', KEY, 'listing', 'offers', 0, 'exchange', 'currency'],
      op: 'set',
      value: 'Divine',
    },
    {
      fixture: 'r9-E2',
      label: 'item a string',
      path: ['result', KEY, 'item'],
      op: 'set',
      value: 'x',
    },
    { fixture: 'r9-E2', label: 'total 1.5', path: ['total'], op: 'set', value: 1.5 },
    { fixture: 'r9-E2', label: 'complexity a string', path: ['complexity'], op: 'set', value: '1' },
    {
      fixture: 'r9-E2',
      label: 'key of 129 characters',
      path: ['result', 'k'.repeat(129)],
      op: 'set',
      value: { id: 'a1', item: null, listing: { offers: [] } },
    },
  ],
} as const;

export const trade2LeaguesAnswerCase: SchemaCase = {
  name: 'Trade2LeaguesAnswer',
  schema: Trade2LeaguesAnswerSchema,
  parse: parseTrade2Leagues,
  fixtures: [{ file: `${TRADE2}/r1.json#/body`, label: 'r1' }],
  mutations: [
    { fixture: 'r1', label: 'result an object', path: ['result'], op: 'set', value: { a: 1 } },
    { fixture: 'r1', label: 'delete id', path: ['result', 0, 'id'], op: 'delete' },
    { fixture: 'r1', label: 'id with a slash', path: ['result', 0, 'id'], op: 'set', value: 'a/b' },
    { fixture: 'r1', label: 'realm a number', path: ['result', 0, 'realm'], op: 'set', value: 2 },
  ],
} as const;

/** Every trade2 exchange and leagues case, read by the case-coverage test. */
export const trade2ExchangeCases: readonly SchemaCase[] = [
  trade2ExchangeAnswerCase,
  trade2LeaguesAnswerCase,
] as const;
