// The ninja-poe1 family's schema case (S1 R25 for S23): the old pricer's recorded PoE1 dense overview
// (`ninja-poe1/PROVENANCE.md`) and its mutation table.
import { parseWith } from '../src/common/parse.ts';
import { NinjaPoe1DenseSchema } from '../src/ninja-poe1/dense-overview.ts';
import type { SchemaCase } from './mutate.ts';

const DENSE = 'packages/contracts/fixtures/ninja-poe1/dense-overview.json';

export const ninjaPoe1DenseCase: SchemaCase = {
  name: 'NinjaPoe1Dense',
  schema: NinjaPoe1DenseSchema,
  parse: (raw) => parseWith(NinjaPoe1DenseSchema, 'NinjaPoe1Dense', raw),
  fixtures: [{ file: DENSE, label: 'dense' }],
  mutations: [
    { fixture: 'dense', label: 'delete itemOverviews', path: ['itemOverviews'], op: 'delete' },
    {
      fixture: 'dense',
      label: 'type a number',
      path: ['itemOverviews', 0, 'type'],
      op: 'set',
      value: 7,
    },
    {
      fixture: 'dense',
      label: 'chaos a string',
      path: ['itemOverviews', 0, 'lines', 1, 'chaos'],
      op: 'set',
      value: '349.9',
    },
    {
      fixture: 'dense',
      label: 'delete name',
      path: ['itemOverviews', 0, 'lines', 0, 'name'],
      op: 'delete',
    },
    {
      fixture: 'dense',
      label: 'variant a number',
      path: ['itemOverviews', 2, 'lines', 0, 'variant'],
      op: 'set',
      value: 1,
    },
  ],
} as const;

/** Every ninja-poe1 case, read by the case-coverage test. */
export const ninjaPoe1Cases: readonly SchemaCase[] = [ninjaPoe1DenseCase] as const;
