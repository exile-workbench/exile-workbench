// @layer unit. S34 R24: the item filters ask takes each game's mod kinds only and caps the mod text; every fixture answer parses.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { parseJsonText } from '../json.ts';
import { AgentItemFiltersAnswerSchema, AgentItemFiltersRequestSchema } from './item-filters.ts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const casesOf = (file: string): Readonly<Record<string, unknown>>[] => {
  const parsed = parseJsonText(readFixture(`packages/contracts/fixtures/agent/${file}`));
  const cases = parsed.ok && isRecord(parsed.value) ? parsed.value['cases'] : undefined;
  return isRecord(cases) ? Object.values(cases).filter(isRecord) : [];
};

const ask = (mods: unknown, game?: string): unknown => ({
  rarity: 'rare',
  baseType: 'Gold Ring',
  mods,
  purpose: 'price_build',
  ...(game === undefined ? {} : { game }),
});

describe('agent item filters', () => {
  it("every case's ask and answer parse, a kind of the other game, a 17-line mod and 4001 characters of mod text refuse at their member", () => {
    const cases = [
      ...casesOf('agent-item-filters.json'),
      ...casesOf('agent-item-filters-poe2.json'),
    ];
    expect(cases).toHaveLength(17);
    for (const c of cases) {
      expect(AgentItemFiltersRequestSchema.safeParse(c['request']).success).toBe(true);
      expect(AgentItemFiltersAnswerSchema.safeParse(c['response']).success).toBe(true);
    }
    const line = [['+40 to maximum Life']];
    expect(AgentItemFiltersRequestSchema.safeParse(ask({ rune: line }, 'poe2')).success).toBe(true);
    const paths = (value: unknown): unknown =>
      AgentItemFiltersRequestSchema.safeParse(value).error?.issues.map((i) => i.path);
    expect(paths(ask({ rune: line }))).toEqual([['mods', 'rune']]);
    expect(paths(ask({ scourge: line }))).toEqual([['mods']]);
    expect(paths(ask({ explicit: [Array(17).fill('x')] }))).toEqual([['mods', 'explicit', 0]]);
    expect(paths(ask({ explicit: [['a'.repeat(4001)]] }))).toEqual([['mods']]);
    expect(paths(ask({ explicit: [['a'.repeat(4000)]] }))).toBeUndefined();
  });
});
