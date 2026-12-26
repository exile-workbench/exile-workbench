// @layer unit. S34 R23: the ninja prices ask is strict (1..200 items, no PoE2 cluster), and both games' answers parse their fixtures.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseJsonText } from '../json.ts';
import {
  AgentNinjaPricesAnswerSchema,
  AgentNinjaPricesPoe2AnswerSchema,
  AgentNinjaPricesRequestSchema,
} from './ninja.ts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const member = (file: string, key: string): Readonly<Record<string, unknown>> => {
  const parsed = parseJsonText(readFixture(`packages/contracts/fixtures/agent/${file}`));
  const value = parsed.ok && isRecord(parsed.value) ? parsed.value[key] : undefined;
  if (!isRecord(value)) {
    throw new Error(`${file} holds no ${key}`);
  }
  return value;
};

describe('agent ninja prices', () => {
  it('the PoE1 and PoE2 asks parse, 0 and 201 items, a PoE2 cluster and an unknown member refuse, and each answer parses under its game', () => {
    const poe1 = member('agent-ninja-prices.json', 'request');
    const poe2 = member('agent-ninja-prices-poe2.json', 'request');
    expect(AgentNinjaPricesRequestSchema.safeParse(poe1).success).toBe(true);
    expect(AgentNinjaPricesRequestSchema.safeParse(poe2).success).toBe(true);
    const item = { key: 'Belt', kind: 'unique', name: 'Mageblood' };
    const ask = (items: readonly unknown[], game?: string): unknown => ({
      items,
      purpose: 'price_build',
      ...(game === undefined ? {} : { game }),
    });
    expect(AgentNinjaPricesRequestSchema.safeParse(ask(Array(200).fill(item))).success).toBe(true);
    expect(AgentNinjaPricesRequestSchema.safeParse(ask(Array(201).fill(item))).success).toBe(false);
    expect(AgentNinjaPricesRequestSchema.safeParse(ask([])).success).toBe(false);
    const cluster = { key: 'Jewel', kind: 'cluster', baseType: 'Large Cluster Jewel' };
    expect(AgentNinjaPricesRequestSchema.safeParse(ask([cluster])).success).toBe(true);
    const refused = AgentNinjaPricesRequestSchema.safeParse(ask([cluster], 'poe2'));
    expect(refused.error?.issues.map((i) => i.path)).toEqual([['items', 0, 'kind']]);
    expect(AgentNinjaPricesRequestSchema.safeParse({ ...poe1, league: 'Standard' }).success).toBe(
      false,
    );

    const answer = member('agent-ninja-prices.json', 'response');
    const answerPoe2 = member('agent-ninja-prices-poe2.json', 'response');
    expect(AgentNinjaPricesAnswerSchema.safeParse(answer).success).toBe(true);
    expect(AgentNinjaPricesPoe2AnswerSchema.safeParse(answerPoe2).success).toBe(true);
    expect(AgentNinjaPricesAnswerSchema.safeParse(answerPoe2).success).toBe(false);
    expect(AgentNinjaPricesPoe2AnswerSchema.safeParse(answer).success).toBe(false);
  });
});
