// @layer unit. S19 R12 / AC12 (branch W): every CurrencyId-keyed schema parses its committed passing fixture with only the currency member replaced by an accented id, and byTradeId's ordinal refine still runs.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { AgentRatesAnswerSchema } from '../agent/rates.ts';
import { parseJsonText } from '../json.ts';
import { NinjaPriceTableSchema } from '../ninja/price-table.ts';
import { PriceRunSchema } from '../price/run.ts';
import { FloorAskSchema, PriceListingSchema } from '../price/shared.ts';
import { Trade2ExchangeAnswerSchema } from '../trade2/exchange.ts';
import { Trade2FetchAnswerSchema } from '../trade2/fetch.ts';

// A \u escape, so no editor normalisation can change it.
const ACCENTED = 'm\u00f3rrigans-insight';
// The first result key of r9-E2 (trade2-exchange.cases.ts).
const KEY = '845088dce0a8372112d69a3938df014a4c2ffb666b3b06e7307715';

type PathKey = string | number;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const json = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`not JSON: ${parsed.error}`);
  }
  return parsed.value;
};

const fixture = (file: string): unknown => json(readFixture(`packages/contracts/fixtures/${file}`));

/** A trade2 recording's body: the wrapper's `body` JSON text, parsed. */
const recordingBody = (file: string): unknown => {
  const wrapper = fixture(file);
  const body = isRecord(wrapper) ? wrapper['body'] : undefined;
  if (typeof body !== 'string') {
    throw new Error(`${file} has no body text`);
  }
  return json(body);
};

const record = (value: unknown, where: string): Readonly<Record<string, unknown>> => {
  if (!isRecord(value)) {
    throw new Error(`${where} is not an object`);
  }
  return value;
};

/** The member at `path`; a missing one throws, so a case never reads past its fixture. */
const at = (value: unknown, path: readonly PathKey[]): unknown =>
  path.reduce<unknown>((node, key) => {
    if (Array.isArray(node) && typeof key === 'number' && key < node.length) {
      const items: readonly unknown[] = node;
      return items[key];
    }
    if (isRecord(node) && typeof key === 'string' && Object.hasOwn(node, key)) {
      return node[key];
    }
    throw new Error(`no member ${String(key)}`);
  }, value);

/** A copy of `value` with the existing member at `path` replaced by `to`. */
const replaced = (value: unknown, path: readonly PathKey[], to: unknown): unknown => {
  const [head, ...rest] = path;
  if (head === undefined) {
    return to;
  }
  if (Array.isArray(value) && typeof head === 'number' && head < value.length) {
    const items: readonly unknown[] = value;
    return items.map((item, i) => (i === head ? replaced(item, rest, to) : item));
  }
  if (isRecord(value) && typeof head === 'string' && Object.hasOwn(value, head)) {
    return { ...value, [head]: replaced(value[head], rest, to) };
  }
  throw new Error(`no member ${String(head)}`);
};

/** The record with key `from` renamed `to`, its value kept, the entries in `order`. */
const renamedKey = (
  value: unknown,
  { from, to, order }: { from: string; to: string; order: (keys: string[]) => string[] },
): Record<string, unknown> => {
  const entries = new Map(
    Object.entries(record(value, 'keyed record')).map(([k, v]) => [k === from ? to : k, v]),
  );
  if (!entries.has(to) || entries.has(from)) {
    throw new Error(`no key ${from}`);
  }
  return Object.fromEntries(order([...entries.keys()]).map((k) => [k, entries.get(k)]));
};

// The order derive.ts sorts byTradeId with: the plain `<` over UTF-16 code units.
const ordinal = (keys: string[]): string[] => keys.toSorted((a, b) => (a < b ? -1 : 1));
const accentedFirst = (keys: string[]): string[] => [
  ACCENTED,
  ...ordinal(keys).filter((k) => k !== ACCENTED),
];

const passes = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;

describe('currency id keyed', () => {
  it("the exchange offer's two currencies, the fetch price currency, byTradeId keys, the agent rates keys, the run mode currency, the floor ask and the listing each accept m\u00f3rrigans-insight, and byTradeId keys chaos then m\u00f3rrigans-insight pass while m\u00f3rrigans-insight then chaos fails the ordinal refine", () => {
    const exchange = recordingBody('trade2/r9-E2.json');
    const offer = ['result', KEY, 'listing', 'offers', 0];
    const fetched = recordingBody('trade2/f/fetch-securable.json');
    const table = fixture('ninja/price-table.json');
    const tableWith = (order: (keys: string[]) => string[]): unknown =>
      replaced(
        table,
        ['byTradeId'],
        renamedKey(at(table, ['byTradeId']), { from: 'alch', to: ACCENTED, order }),
      );
    const rates = at(fixture('agent/agent-rates-poe2.json'), ['response']);
    const run = fixture('price/run-ring.json');
    const ask = at(fixture('price/shared-members.json'), ['floor', 'asks', 0]);

    const accepted = {
      'exchange offer exchange.currency': passes(
        Trade2ExchangeAnswerSchema,
        replaced(exchange, [...offer, 'exchange', 'currency'], ACCENTED),
      ),
      'exchange offer item.currency': passes(
        Trade2ExchangeAnswerSchema,
        replaced(exchange, [...offer, 'item', 'currency'], ACCENTED),
      ),
      'fetch price currency': passes(
        Trade2FetchAnswerSchema,
        replaced(fetched, ['result', 0, 'listing', 'price', 'currency'], ACCENTED),
      ),
      'byTradeId keys': passes(NinjaPriceTableSchema, tableWith(ordinal)),
      'agent rates keys': passes(
        AgentRatesAnswerSchema,
        replaced(
          rates,
          ['rates'],
          renamedKey(at(rates, ['rates']), { from: 'alch', to: ACCENTED, order: (k) => k }),
        ),
      ),
      'run mode currency': passes(PriceRunSchema, replaced(run, ['mode', 'currency'], ACCENTED)),
      'floor ask currency': passes(FloorAskSchema, replaced(ask, ['currency'], ACCENTED)),
      'listing currency': passes(
        PriceListingSchema,
        replaced(at(run, ['listings', 0]), ['currency'], ACCENTED),
      ),
    };
    expect(accepted).toEqual(Object.fromEntries(Object.keys(accepted).map((k) => [k, true])));

    // The keys in the passing order hold chaos before the accented id; the accented id first fails the ordinal refine.
    expect(Object.keys(record(at(tableWith(ordinal), ['byTradeId']), 'byTradeId'))).toEqual([
      'chaos',
      'divine',
      'exalted',
      ACCENTED,
    ]);
    const misordered = NinjaPriceTableSchema.safeParse(tableWith(accentedFirst));
    expect(misordered.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
      ['byTradeId', 'byTradeId keys are ordinal-sorted'],
    ]);
  });
});
