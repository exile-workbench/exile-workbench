// Mutation tables (S1 R25) for S22's PoeLeaguesAnswer over the synthetic PoE1 leagues answer (D-S22-6).
import { parsePoeLeagues, PoeLeaguesAnswerSchema } from '../src/trade/leagues.ts';
import type { SchemaCase } from './mutate.ts';

const TRADE = 'packages/contracts/fixtures/trade';

export const poeLeaguesAnswerCase: SchemaCase = {
  name: 'PoeLeaguesAnswer',
  schema: PoeLeaguesAnswerSchema,
  parse: parsePoeLeagues,
  fixtures: [{ file: `${TRADE}/poe1-leagues.json#/body`, label: 'leagues' }],
  mutations: [
    { fixture: 'leagues', label: 'delete id', path: [0, 'id'], op: 'delete' },
    {
      fixture: 'leagues',
      label: 'rules[0].id a number',
      path: [1, 'rules', 0, 'id'],
      op: 'set',
      value: 7,
    },
    { fixture: 'leagues', label: 'rules an object', path: [0, 'rules'], op: 'set', value: {} },
    { fixture: 'leagues', label: 'event a string', path: [5, 'event'], op: 'set', value: 'yes' },
  ],
} as const;

/** Every trade (PoE1) case, read by the case-coverage test. */
export const tradeCases: readonly SchemaCase[] = [poeLeaguesAnswerCase] as const;
