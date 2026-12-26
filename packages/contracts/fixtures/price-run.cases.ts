// The PriceRun case table (S1 R12, AC12, R25): run-ring and its mutation rows, each refused at its path.
import { parseWith } from '../src/common/parse.ts';
import { parsePriceRun, PriceRungSchema, PriceRunSchema } from '../src/price/run.ts';
import { LowerRollsSchema } from '../src/price/shared.ts';
import type { MutationRow, SchemaCase } from './mutate.ts';

export const RUN_RING = 'packages/contracts/fixtures/price/run-ring.json';
const LOWER_ROLLS = 'packages/contracts/fixtures/price/shared-members.json#/lowerRolls';

// The replay identity a replay carries forward unchanged (R12, must-know "A replay carries ...").
const REPLAY_IDENTITY = [
  'queryBody',
  'modVector',
  'droppedMods',
  'loweredMins',
  'soften',
  'relaxedIdentity',
  'unimposedMods',
  'populationSwap',
] as const;

const ring = (row: Omit<MutationRow, 'fixture'>): MutationRow => ({ fixture: 'run-ring', ...row });

export const priceRunCases: readonly SchemaCase[] = [
  {
    name: 'PriceRun',
    schema: PriceRunSchema,
    parse: parsePriceRun,
    fixtures: [{ file: RUN_RING, label: 'run-ring' }],
    mutations: [
      ...REPLAY_IDENTITY.map((member) =>
        ring({ label: `delete ${member}`, path: [member], op: 'delete' }),
      ),
      ring({ label: 'delete runId', path: ['runId'], op: 'delete' }),
      ring({
        label: 'runId of 31 hex characters',
        path: ['runId'],
        op: 'set',
        value: '5f0c3a9e7b214d68a1c4e9f2b7d03a6',
      }),
      ring({ label: 'step index 0', path: ['steps', 0, 'index'], op: 'set', value: 0 }),
      ring({ label: 'v 2', path: ['v'], op: 'set', value: 2 }),
    ],
  },
  {
    // S13 R11: one stored rung, as the learner reads it.
    name: 'PriceRung',
    schema: PriceRungSchema,
    parse: (raw) => parseWith(PriceRungSchema, 'PriceRung', raw),
    fixtures: [{ file: `${RUN_RING}#/rungs/0`, label: 'run-ring rung 0' }],
    mutations: [
      {
        fixture: 'run-ring rung 0',
        label: 'delete totalAfter',
        path: ['totalAfter'],
        op: 'delete',
      },
      {
        fixture: 'run-ring rung 0',
        label: 'totalBefore -1',
        path: ['totalBefore'],
        op: 'set',
        value: -1,
      },
    ],
  },
  {
    // S4 R13: the lines a price asked for lower, at least one.
    name: 'LowerRolls',
    schema: LowerRollsSchema,
    parse: (raw) => parseWith(LowerRollsSchema, 'LowerRolls', raw),
    fixtures: [{ file: LOWER_ROLLS, label: 'lower rolls' }],
    mutations: [
      { fixture: 'lower rolls', label: 'min as text', path: [0, 'min'], op: 'set', value: '1' },
      { fixture: 'lower rolls', label: 'delete text', path: [0, 'text'], op: 'delete' },
    ],
  },
] as const;
