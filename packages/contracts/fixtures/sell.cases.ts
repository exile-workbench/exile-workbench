// The sell family's schema cases (S15b R1, R3): the hand-written sell/sales.json and sell/my-market-items.json, one passing fixture per schema and the mutations each must refuse.
import { parseWith } from '../src/common/parse.ts';
import { ItemSummarySchema } from '../src/sell/item-summary.ts';
import { MyMarketItemsAnswerSchema } from '../src/sell/my-market-items.ts';
import { SalesAnswerSchema, SalesRowSchema } from '../src/sell/sales.ts';
import type { MutationRow, PathKey, SchemaCase } from './mutate.ts';

const SALES = 'packages/contracts/fixtures/sell/sales.json';
const ITEMS = 'packages/contracts/fixtures/sell/my-market-items.json';

const deleteRow = (fixture: string, path: readonly PathKey[]): MutationRow => ({
  fixture,
  label: `delete ${path.join('.')}`,
  path,
  op: 'delete',
});

const setRow = (fixture: string, path: readonly PathKey[], value: unknown): MutationRow => ({
  fixture,
  label: `${path.join('.')} ${JSON.stringify(value)}`,
  path,
  op: 'set',
  value,
});

export const salesRowCase: SchemaCase = {
  name: 'SalesRow',
  schema: SalesRowSchema,
  parse: (raw) => parseWith(SalesRowSchema, 'SalesRow', raw),
  fixtures: [
    { file: `${SALES}#/rows/0`, label: 'stamped' },
    { file: `${SALES}#/rows/1`, label: 'ledger' },
  ],
  mutations: [
    deleteRow('stamped', ['stamped']),
    setRow('stamped', ['extra'], 1),
    setRow('stamped', ['ask', 'extra'], 1),
    setRow('stamped', ['price', 'amount'], '3'),
    setRow('ledger', ['listingId'], 'not-an-id'),
    deleteRow('ledger', ['rates']),
  ],
} as const;

export const salesAnswerCase: SchemaCase = {
  name: 'SalesAnswer',
  schema: SalesAnswerSchema,
  parse: (raw) => parseWith(SalesAnswerSchema, 'SalesAnswer', raw),
  fixtures: [{ file: SALES, label: 'sales' }],
  mutations: [
    setRow('sales', ['ok'], false),
    deleteRow('sales', ['next']),
    deleteRow('sales', ['rows', 0, 'stamped']),
    setRow('sales', ['rows', 1, 'extra'], 1),
    setRow('sales', ['extra'], 1),
  ],
} as const;

export const itemSummaryCase: SchemaCase = {
  name: 'ItemSummary',
  schema: ItemSummarySchema,
  parse: (raw) => parseWith(ItemSummarySchema, 'ItemSummary', raw),
  fixtures: [{ file: `${ITEMS}#/items/0/item`, label: 'named' }],
  mutations: [
    deleteRow('named', ['sub']),
    setRow('named', ['mods', 0], 7),
    setRow('named', ['extra'], 1),
  ],
} as const;

export const myMarketItemsAnswerCase: SchemaCase = {
  name: 'MyMarketItemsAnswer',
  schema: MyMarketItemsAnswerSchema,
  parse: (raw) => parseWith(MyMarketItemsAnswerSchema, 'MyMarketItemsAnswer', raw),
  fixtures: [{ file: ITEMS, label: 'items' }],
  mutations: [
    setRow('items', ['ok'], false),
    setRow('items', ['items', 1, 'extra'], 1),
    deleteRow('items', ['items', 0, 'item']),
    setRow('items', ['extra'], 1),
  ],
} as const;

export const sellCases: readonly SchemaCase[] = [
  salesRowCase,
  salesAnswerCase,
  itemSummaryCase,
  myMarketItemsAnswerCase,
] as const;
