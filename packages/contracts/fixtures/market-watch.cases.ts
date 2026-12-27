// The market-watch family's schema cases: the hand-written market-watch/my-market.json, its two rows, and
// the mutations MyMarketAnswer must refuse.
import { parseWith } from '../src/common/parse.ts';
import { MyMarketAnswerSchema } from '../src/market-watch/my-market.ts';
import type { MutationRow, PathKey, SchemaCase } from './mutate.ts';

const MY_MARKET = 'packages/contracts/fixtures/market-watch/my-market.json';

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

export const myMarketAnswerCase: SchemaCase = {
  name: 'MyMarketAnswer',
  schema: MyMarketAnswerSchema,
  parse: (raw) => parseWith(MyMarketAnswerSchema, 'MyMarketAnswer', raw),
  fixtures: [{ file: MY_MARKET, label: 'answer' }],
  mutations: [
    setRow('answer', ['ok'], false),
    setRow('answer', ['league'], '..'),
    deleteRow('answer', ['rows', 0, 'band', 'price']),
    deleteRow('answer', ['rows', 0, 'verdict']),
    deleteRow('answer', ['rows', 0, 'nextCut', 'due']),
    setRow('answer', ['rows', 0, 'verdict', 'action'], 'raise'),
    setRow('answer', ['rows', 0, 'priced'], 'cached'),
    setRow('answer', ['rows', 0, 'listingId'], 'not-an-id'),
    setRow('answer', ['rows', 1, 'status'], 'bogus'),
    setRow('answer', ['rows', 0, 'nextCut', 'listedHours'], 1.5),
    setRow('answer', ['rows', 0, 'extra'], 1),
    setRow('answer', ['extra'], 1),
  ],
} as const;

export const marketWatchCases: readonly SchemaCase[] = [myMarketAnswerCase] as const;
