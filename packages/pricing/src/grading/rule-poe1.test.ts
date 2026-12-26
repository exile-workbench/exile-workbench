// @layer unit. S30 R9, D-S30P-1: TruthRuleSchema takes a PoE1 rule, refuses any other game, and parses PoE2's v1 as before.
import { describe, expect, it } from 'vitest';
import { TruthRuleSchema } from './rule.ts';

const V1 = {
  id: 'truth-rule-v1',
  game: 'poe2',
  bar: 20,
  worst: 40,
  harvestMaxAgeMs: 172_800_000,
  sources: ['vanish', 'ledger', 'note', 'old-note', 'harvest'],
  text: 'The v1 rule.',
} as const;

const pathsOf = (value: unknown): readonly (readonly PropertyKey[])[] =>
  TruthRuleSchema.safeParse(value).error?.issues.map((i) => i.path) ?? [];

describe('TruthRuleSchema per game', () => {
  it("a poe1 rule of vanish, ledger and note parses to itself, PoE2's v1 parses as before, and poe3 or a null game is refused", () => {
    const poe1 = { ...V1, game: 'poe1', sources: ['vanish', 'ledger', 'note'] } as const;
    expect(TruthRuleSchema.safeParse(poe1).data).toEqual(poe1);
    expect(TruthRuleSchema.safeParse(V1).data).toEqual(V1);
    expect(pathsOf({ ...V1, game: 'poe3' })).toEqual([['game']]);
    expect(pathsOf({ ...V1, game: null })).toEqual([['game']]);
  });
});
