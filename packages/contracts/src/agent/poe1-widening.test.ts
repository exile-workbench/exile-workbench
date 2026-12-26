// @layer unit. S34 R18, R20, R22, AC25: the PoE1 widening of the search and price asks, and ratesFrom carried through unchanged.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJsonText } from '../json.ts';
import { RatesFromSchema } from '../price/shared.ts';
import {
  AgentPriceItemAnswerPoe1Schema,
  AgentPriceItemAnswerSchema,
  AgentPriceItemRequestSchema,
} from './price.ts';
import { AgentRatesAnswerSchema } from './rates.ts';
import { AgentSearchRequestSchema } from './search.ts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const at = (file: string, ...path: readonly string[]): Readonly<Record<string, unknown>> => {
  const parsed = parseJsonText(readFixture(`packages/contracts/fixtures/${file}`));
  let value: unknown = parsed.ok ? parsed.value : undefined;
  for (const key of path) {
    value = isRecord(value) ? value[key] : undefined;
  }
  if (!isRecord(value)) {
    throw new Error(`${file} holds no object at ${path.join('/')}`);
  }
  // S1 R28: a contract case is read without its comment.
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'comment'));
};

/** Every `source` the rates owner's RatesFromSchema takes, read from the schema itself. */
const ratesSources = (): string[] => {
  const json = z.toJSONSchema(RatesFromSchema);
  const source = json.properties?.['source'];
  const values: unknown = isRecord(source) ? source['enum'] : undefined;
  return Array.isArray(values) ? values.filter((v): v is string => typeof v === 'string') : [];
};

const RING = {
  name: 'Rift Spiral',
  typeLine: 'Organic Ring',
  frameType: 2,
  identified: true,
} as const;
/** A copy of `value` without `key`. */
const without = (value: unknown, key: string): Record<string, unknown> =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter(([k]) => k !== key)) : {};

describe('PoE1 widening', () => {
  it('a search and a price ask with no game parse as PoE1, a PoE1 price ask takes exactly one of itemText and item, and ratesFrom passes every RatesFrom source through unchanged', () => {
    const search = at('agent/agent-trade-search.json', 'request');
    expect(search['game']).toBeUndefined();
    expect(AgentSearchRequestSchema.safeParse(search).success).toBe(true);

    const itemText = { itemText: 'Item Class: Rings', purpose: 'price_build' };
    const item = { item: RING, purpose: 'price_build' };
    expect(AgentPriceItemRequestSchema.safeParse(itemText).success).toBe(true);
    expect(AgentPriceItemRequestSchema.safeParse(item).success).toBe(true);
    expect(AgentPriceItemRequestSchema.safeParse({ ...item, game: 'poe1' }).success).toBe(true);
    // The PoE1 item is GGG's object: a member PoE1 JSON carries and the schema does not name passes through.
    const parsedItem = AgentPriceItemRequestSchema.safeParse({
      ...item,
      item: { ...RING, influences: { shaper: true } },
    });
    expect(parsedItem.data?.item).toEqual({ ...RING, influences: { shaper: true } });
    // errors.bothForms and errors.neitherForm: one issue at the ask itself, the old wire's text.
    for (const name of ['bothForms', 'neitherForm']) {
      const entry = at('agent/agent-price-item.json', 'errors', name);
      const issues = AgentPriceItemRequestSchema.safeParse(entry['request']).error?.issues ?? [];
      expect([name, issues.map((i) => [i.path, i.message])]).toEqual([
        name,
        [[[], 'exactly one of item and itemText is required']],
      ]);
    }
    expect(AgentPriceItemRequestSchema.safeParse({ ...item, item: 'Rift Spiral' }).success).toBe(
      false,
    );
    expect(AgentPriceItemRequestSchema.safeParse({ ...item, league: 'Standard' }).success).toBe(
      false,
    );
    expect(AgentPriceItemRequestSchema.safeParse({ ...item, excludeListingIds: [] }).success).toBe(
      false,
    );
    expect(AgentPriceItemRequestSchema.safeParse({ ...itemText, game: 'poe3' }).success).toBe(
      false,
    );
    // PoE2 keeps its own forms: the raw item object is no PoE2 JSON form.
    expect(AgentPriceItemRequestSchema.safeParse({ ...itemText, game: 'poe2' }).success).toBe(true);
    expect(AgentPriceItemRequestSchema.safeParse({ ...item, game: 'poe2' }).success).toBe(false);

    const poe1Answer = at('agent/agent-price-item.json', 'cases', 'jsonItem', 'response');
    expect(poe1Answer['game']).toBeUndefined();
    expect(AgentPriceItemAnswerPoe1Schema.safeParse(poe1Answer).success).toBe(true);
    expect(AgentPriceItemAnswerPoe1Schema.safeParse({ ...poe1Answer, game: 'poe1' }).success).toBe(
      false,
    );

    const sources = ratesSources();
    expect(sources.length).toBeGreaterThan(1);
    const poe2Answer = at('price/page-price-item-poe2.json', 'cases', 'ringExalted', 'response');
    const agentAnswer = without(poe2Answer, 'shown');
    const rates = at('agent/agent-rates-poe2.json', 'response');
    for (const source of sources) {
      const ratesFrom = { ...at('agent/agent-rates-poe2.json', 'response', 'ratesFrom'), source };
      const price = AgentPriceItemAnswerSchema.safeParse({ ...agentAnswer, ratesFrom });
      expect(price.data?.ratesFrom, source).toEqual(ratesFrom);
      const rated = AgentRatesAnswerSchema.safeParse({ ...rates, ratesFrom });
      expect(rated.data?.ratesFrom, source).toEqual(ratesFrom);
    }
  });
});
