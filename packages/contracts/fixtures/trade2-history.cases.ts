// Mutation table (S1 R25) for Trade2HistoryAnswer (S12c R1) over the hand-written history fixture (not a recording, not in MANIFEST.json).
import { parseTrade2History, Trade2HistoryAnswerSchema } from '../src/trade2/history.ts';
import type { SchemaCase } from './mutate.ts';

const HISTORY = 'packages/contracts/fixtures/trade2/history';

export const trade2HistoryAnswerCase: SchemaCase = {
  name: 'Trade2HistoryAnswer',
  schema: Trade2HistoryAnswerSchema,
  parse: parseTrade2History,
  fixtures: [{ file: `${HISTORY}/poe1-shape-synthetic.json`, label: 'synthetic' }],
  mutations: [
    { fixture: 'synthetic', label: 'delete result', path: ['result'], op: 'delete' },
    { fixture: 'synthetic', label: 'result an object', path: ['result'], op: 'set', value: {} },
    { fixture: 'synthetic', label: 'delete item_id', path: ['result', 0, 'item_id'], op: 'delete' },
    {
      fixture: 'synthetic',
      label: 'item_id a number',
      path: ['result', 0, 'item_id'],
      op: 'set',
      value: 1,
    },
    { fixture: 'synthetic', label: 'delete time', path: ['result', 0, 'time'], op: 'delete' },
    {
      fixture: 'synthetic',
      label: 'time without an offset',
      path: ['result', 0, 'time'],
      op: 'set',
      value: '2026-09-01T12:00:00',
    },
    { fixture: 'synthetic', label: 'delete price', path: ['result', 1, 'price'], op: 'delete' },
    {
      fixture: 'synthetic',
      label: 'amount a string',
      path: ['result', 1, 'price', 'amount'],
      op: 'set',
      value: '2',
    },
    {
      fixture: 'synthetic',
      label: 'currency empty',
      path: ['result', 1, 'price', 'currency'],
      op: 'set',
      value: '',
    },
    { fixture: 'synthetic', label: 'delete item', path: ['result', 2, 'item'], op: 'delete' },
    {
      fixture: 'synthetic',
      label: 'item a string',
      path: ['result', 2, 'item'],
      op: 'set',
      value: 'x',
    },
  ],
} as const;

/** Every trade2 history case, read by the case-coverage test. */
export const trade2HistoryCases: readonly SchemaCase[] = [trade2HistoryAnswerCase] as const;
