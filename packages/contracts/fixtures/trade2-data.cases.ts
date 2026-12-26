// Mutation table (S1 R25) for Trade2DataAnswer over the hand-written data/stats fixture (not a recording, not in MANIFEST.json).
import { parseTrade2Data, Trade2DataAnswerSchema } from '../src/trade2/data.ts';
import type { SchemaCase } from './mutate.ts';

export const trade2DataAnswerCase: SchemaCase = {
  name: 'Trade2DataAnswer',
  schema: Trade2DataAnswerSchema,
  parse: parseTrade2Data,
  fixtures: [{ file: 'packages/contracts/fixtures/trade2/data-stats.json', label: 'data-stats' }],
  mutations: [
    { fixture: 'data-stats', label: 'delete result', path: ['result'], op: 'delete' },
    { fixture: 'data-stats', label: 'result an object', path: ['result'], op: 'set', value: {} },
    { fixture: 'data-stats', label: 'entry a string', path: ['result', 0], op: 'set', value: 'x' },
  ],
} as const;

/** Every trade2 data case, read by the case-coverage test (Task 13). */
export const trade2DataCases: readonly SchemaCase[] = [trade2DataAnswerCase] as const;
