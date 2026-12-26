// The ninja family's schema cases (S1 R25 for S8): a trimmed copy of the recorded Currency overview, a hand-written pass
// and price table, and their mutation tables. NinjaExchangeType is a member case in all-cases.ts. S17 adds the stash
// overview, the v2 pass and table beside the v1 ones, and the NinjaUniqueType member case.
import { parseWith } from '../src/common/parse.ts';
import { NinjaExchangeOverviewSchema } from '../src/ninja/overview.ts';
import { NinjaPassSchema } from '../src/ninja/pass.ts';
import { NinjaPriceTableSchema } from '../src/ninja/price-table.ts';
import { NinjaStashOverviewSchema } from '../src/ninja/stash-overview.ts';
import { NinjaTypeSchema, NinjaUniqueTypeSchema } from '../src/ninja/unique-type.ts';
import type { z } from 'zod';
import type { SchemaCase } from './mutate.ts';

const OVERVIEW = 'packages/contracts/fixtures/ninja/currency-overview.json';
const PASS = 'packages/contracts/fixtures/ninja/pass.json';
const PRICE_TABLE = 'packages/contracts/fixtures/ninja/price-table.json';
const STASH_OVERVIEW = 'packages/contracts/fixtures/ninja/stash-overview.json';
const PASS_V2 = 'packages/contracts/fixtures/ninja/pass-v2.json';
const PRICE_TABLE_V2 = 'packages/contracts/fixtures/ninja/price-table-v2.json';
const UNIQUE_OVERVIEW = `${PASS_V2}#/overviews/2`;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const typeOf = (raw: unknown): unknown => (isRecord(raw) ? raw['type'] : undefined);

/** Parses a pass overview's `type` member, a refusal's issue paths under `type`. */
const parseTypeMember = (
  schema: z.ZodType,
  name: string,
  raw: unknown,
): ReturnType<SchemaCase['parse']> => {
  const parsed = parseWith(schema, name, typeOf(raw));
  if (parsed.ok) {
    return parsed;
  }
  const issues = parsed.error.issues.map((issue) => ({
    ...issue,
    path: ['type', ...issue.path],
  }));
  return { ok: false, error: { ...parsed.error, issues } };
};

const ninjaUniqueTypeCase: SchemaCase = {
  name: 'NinjaUniqueType',
  schema: NinjaUniqueTypeSchema,
  parse: (raw) => parseTypeMember(NinjaUniqueTypeSchema, 'NinjaUniqueType', raw),
  fixtures: [{ file: UNIQUE_OVERVIEW, label: 'member' }],
  mutations: [
    { fixture: 'member', label: 'type "Currency"', path: ['type'], op: 'set', value: 'Currency' },
  ],
} as const;

const ninjaTypeCase: SchemaCase = {
  name: 'NinjaType',
  schema: NinjaTypeSchema,
  parse: (raw) => parseTypeMember(NinjaTypeSchema, 'NinjaType', raw),
  fixtures: [{ file: UNIQUE_OVERVIEW, label: 'member' }],
  mutations: [
    {
      fixture: 'member',
      label: 'type "UniqueWeapon"',
      path: ['type'],
      op: 'set',
      value: 'UniqueWeapon',
    },
  ],
} as const;

const ninjaStashOverviewCase: SchemaCase = {
  name: 'NinjaStashOverview',
  schema: NinjaStashOverviewSchema,
  parse: (raw) => parseWith(NinjaStashOverviewSchema, 'NinjaStashOverview', raw),
  fixtures: [{ file: STASH_OVERVIEW, label: 'flasks' }],
  mutations: [
    { fixture: 'flasks', label: 'no lines', path: ['lines'], op: 'delete' },
    { fixture: 'flasks', label: 'name 7', path: ['lines', 0, 'name'], op: 'set', value: 7 },
    {
      fixture: 'flasks',
      label: 'primaryValue "5"',
      path: ['lines', 0, 'primaryValue'],
      op: 'set',
      value: '5',
    },
  ],
} as const;

const ninjaExchangeOverviewCase: SchemaCase = {
  name: 'NinjaExchangeOverview',
  schema: NinjaExchangeOverviewSchema,
  parse: (raw) => parseWith(NinjaExchangeOverviewSchema, 'NinjaExchangeOverview', raw),
  fixtures: [{ file: OVERVIEW, label: 'currency' }],
  mutations: [
    { fixture: 'currency', label: 'no lines', path: ['lines'], op: 'delete' },
    { fixture: 'currency', label: 'line without id', path: ['lines', 0, 'id'], op: 'delete' },
    {
      fixture: 'currency',
      label: 'rate "10.67"',
      path: ['core', 'rates', 'chaos'],
      op: 'set',
      value: '10.67',
    },
  ],
} as const;

const ninjaPassCase: SchemaCase = {
  name: 'NinjaPass',
  schema: NinjaPassSchema,
  parse: (raw) => parseWith(NinjaPassSchema, 'NinjaPass', raw),
  fixtures: [
    { file: PASS, label: 'pass' },
    { file: PASS_V2, label: 'pass v2' },
  ],
  mutations: [
    { fixture: 'pass', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    { fixture: 'pass', label: 'v 3', path: ['v'], op: 'set', value: 3 },
    {
      fixture: 'pass v2',
      label: 'v2 unique type twice',
      path: ['overviews', 1, 'type'],
      op: 'set',
      value: 'UniqueFlasks',
    },
    {
      fixture: 'pass v2',
      label: 'v2 missing Bogus',
      path: ['missing', 0],
      op: 'set',
      value: 'Bogus',
    },
    { fixture: 'pass', label: 'missing empty', path: ['missing'], op: 'set', value: [] },
    {
      fixture: 'pass',
      label: 'overviews out of table order',
      path: ['overviews', 0, 'type'],
      op: 'set',
      value: 'Verisium',
    },
  ],
} as const;

const ninjaPriceTableCase: SchemaCase = {
  name: 'NinjaPriceTable',
  schema: NinjaPriceTableSchema,
  parse: (raw) => parseWith(NinjaPriceTableSchema, 'NinjaPriceTable', raw),
  fixtures: [
    { file: PRICE_TABLE, label: 'table' },
    { file: PRICE_TABLE_V2, label: 'table v2' },
  ],
  mutations: [
    {
      fixture: 'table v2',
      label: 'v2 uniques empty array',
      path: ['uniques', "Olroth's Resolve"],
      op: 'set',
      value: [],
    },
    {
      fixture: 'table v2',
      label: 'v2 core bound 0',
      path: ['core', 'chaos', 'bound'],
      op: 'set',
      value: 0,
    },
    { fixture: 'table', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    {
      fixture: 'table',
      label: 'line thin "no"',
      path: ['lines', 'Orb of Alchemy', 'thin'],
      op: 'set',
      value: 'no',
    },
    { fixture: 'table', label: 'divineChaos 0', path: ['divineChaos'], op: 'set', value: 0 },
    {
      fixture: 'table',
      label: 'currencySha256 not hex',
      path: ['currencySha256'],
      op: 'set',
      value: 'x',
    },
  ],
} as const;

export const ninjaCases: readonly SchemaCase[] = [
  ninjaExchangeOverviewCase,
  ninjaStashOverviewCase,
  ninjaPassCase,
  ninjaPriceTableCase,
  ninjaUniqueTypeCase,
  ninjaTypeCase,
] as const;
