// Mutation tables (S1 R25) for Trade2FetchAnswer and Trade2Listing over the scrubbed trade2 fetch recordings.
import { parseWith } from '../src/common/parse.ts';
import {
  parseTrade2Fetch,
  Trade2FetchAnswerSchema,
  Trade2ListingSchema,
} from '../src/trade2/fetch.ts';
import type { SchemaCase } from './mutate.ts';

const TRADE2 = 'packages/contracts/fixtures/trade2';

export const trade2FetchAnswerCase: SchemaCase = {
  name: 'Trade2FetchAnswer',
  schema: Trade2FetchAnswerSchema,
  parse: parseTrade2Fetch,
  fixtures: [
    { file: `${TRADE2}/r5.json#/body`, label: 'r5' },
    { file: `${TRADE2}/f/fetch-any.json#/body`, label: 'fetch-any' },
    { file: `${TRADE2}/f/fetch-online.json#/body`, label: 'fetch-online' },
    { file: `${TRADE2}/f/fetch-securable.json#/body`, label: 'fetch-securable' },
  ],
  mutations: [
    { fixture: 'r5', label: 'delete id', path: ['result', 0, 'id'], op: 'delete' },
    {
      fixture: 'r5',
      label: 'price.amount "1"',
      path: ['result', 0, 'listing', 'price', 'amount'],
      op: 'set',
      value: '1',
    },
    {
      fixture: 'r5',
      label: 'identified "true"',
      path: ['result', 0, 'item', 'identified'],
      op: 'set',
      value: 'true',
    },
    // r5 holds the 10 entries of the cap: an 11th, even a null one, breaks it.
    { fixture: 'r5', label: '11 entries', path: ['result', 10], op: 'set', value: null },
    {
      fixture: 'r5',
      label: 'indexed without an offset',
      path: ['result', 0, 'listing', 'indexed'],
      op: 'set',
      value: '2026-10-10T16:09:17',
    },
    {
      fixture: 'r5',
      label: 'price.amount -1',
      path: ['result', 0, 'listing', 'price', 'amount'],
      op: 'set',
      value: -1,
    },
    {
      fixture: 'r5',
      label: 'currency upper-case',
      path: ['result', 0, 'listing', 'price', 'currency'],
      op: 'set',
      value: 'Divine',
    },
    { fixture: 'r5', label: 'fee -1', path: ['result', 0, 'listing', 'fee'], op: 'set', value: -1 },
    {
      fixture: 'r5',
      label: 'ilvl 1.5',
      path: ['result', 0, 'item', 'ilvl'],
      op: 'set',
      value: 1.5,
    },
    {
      fixture: 'r5',
      label: 'mod line a number',
      path: ['result', 0, 'item', 'explicitMods', 0],
      op: 'set',
      value: 1,
    },
    {
      fixture: 'r5',
      label: 'mod object without description',
      path: ['result', 0, 'item', 'explicitMods', 0, 'description'],
      op: 'delete',
    },
    { fixture: 'r5', label: 'result an object', path: ['result'], op: 'set', value: { a: 1 } },
    { fixture: 'r5', label: 'delete result', path: ['result'], op: 'delete' },
    { fixture: 'r5', label: 'delete listing', path: ['result', 0, 'listing'], op: 'delete' },
    { fixture: 'r5', label: 'delete item', path: ['result', 0, 'item'], op: 'delete' },
  ],
} as const;

export const trade2ListingCase: SchemaCase = {
  name: 'Trade2Listing',
  schema: Trade2ListingSchema,
  parse: (raw) => parseWith(Trade2ListingSchema, 'Trade2Listing', raw),
  fixtures: [{ file: `${TRADE2}/f/fetch-securable.json#/body/result/0`, label: 'securable 0' }],
  mutations: [
    { fixture: 'securable 0', label: 'delete id', path: ['id'], op: 'delete' },
    {
      fixture: 'securable 0',
      label: 'account.name a number',
      path: ['listing', 'account', 'name'],
      op: 'set',
      value: 1,
    },
    {
      fixture: 'securable 0',
      label: 'item a string',
      path: ['item'],
      op: 'set',
      value: 'x',
    },
  ],
} as const;

/** Every trade2 fetch case, read by the case-coverage test (Task 13). */
export const trade2FetchCases: readonly SchemaCase[] = [
  trade2FetchAnswerCase,
  trade2ListingCase,
] as const;
