// @layer unit. S18 R6, R7, R31, AC6: the truth rule's strict schema and the pure lock check that picks the rule a run grades under.
import { describe, expect, it } from 'vitest';
import { checkRule, TruthRuleSchema } from './rule.ts';

const V1 = {
  id: 'truth-rule-v1',
  game: 'poe2',
  bar: 20,
  worst: 40,
  harvestMaxAgeMs: 172_800_000,
  sources: ['vanish', 'ledger', 'note', 'old-note', 'harvest'],
  text: 'The v1 rule.',
} as const;

const bytesOf = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));

/** A stand-in hash: the byte sum in 64 hex digits, so two different files hash apart. */
const fakeSha = (bytes: Uint8Array): string =>
  bytes
    .reduce((sum, b) => sum + b, 0)
    .toString(16)
    .padStart(64, '0');

describe('TruthRuleSchema', () => {
  it('truth-rule-v1 passes with bar 20, worst 40, harvestMaxAgeMs 172800000 and the five sources, and an added member, bar 0 and a source owner-ask are each refused', () => {
    const parsed = TruthRuleSchema.safeParse(V1);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(V1);
    expect(TruthRuleSchema.safeParse({ ...V1, extra: 1 }).success).toBe(false);
    expect(TruthRuleSchema.safeParse({ ...V1, bar: 0 }).success).toBe(false);
    expect(TruthRuleSchema.safeParse({ ...V1, worst: 0 }).success).toBe(false);
    expect(TruthRuleSchema.safeParse({ ...V1, sources: ['vanish', 'owner-ask'] }).success).toBe(
      false,
    );
  });
});

describe('TruthRuleSchema repeats', () => {
  it('rule v2 holds its gaps and shuffles, a PoE1 rule with them, a gap window turned round, a share over 1 and an unknown member are refused', () => {
    const repeats = {
      minGapMs: 7_200_000,
      maxGapMs: 604_800_000,
      shuffle: { runs: 1000, seed: 1, maxShare: 0.05 },
    } as const;
    const v2 = { ...V1, id: 'truth-rule-v2', repeats } as const;
    expect(TruthRuleSchema.safeParse(v2).data).toEqual(v2);
    const refused = [
      { ...v2, game: 'poe1' },
      { ...v2, repeats: { ...repeats, minGapMs: 604_800_001 } },
      { ...v2, repeats: { ...repeats, shuffle: { ...repeats.shuffle, maxShare: 1.1 } } },
      { ...v2, repeats: { ...repeats, shuffle: { ...repeats.shuffle, seed: 0 } } },
      { ...v2, repeats: { ...repeats, extra: 1 } },
    ];
    expect(refused.map((r) => TruthRuleSchema.safeParse(r).success)).toEqual(
      refused.map(() => false),
    );
  });
});

describe('checkRule', () => {
  it('the highest-numbered locked file is chosen, a sha256 mismatch answers rule-unlocked and a schema refusal rule-invalid', () => {
    const v1 = bytesOf(V1);
    const v2Rule = { ...V1, id: 'truth-rule-v2', bar: 30 };
    const v2 = bytesOf(v2Rule);
    const v10 = bytesOf({ ...V1, id: 'truth-rule-v10', bar: 25 });
    const files = new Map([
      ['truth-rule-v1.json', v1],
      ['truth-rule-v2.json', v2],
      ['truth-rule-v10.json', v10],
    ]);
    const both = { 'truth-rule-v1.json': fakeSha(v1), 'truth-rule-v2.json': fakeSha(v2) };
    expect(checkRule({ lock: both, files, sha256: fakeSha })).toEqual({
      ok: true,
      value: { rule: v2Rule, file: 'truth-rule-v2.json', sha256: fakeSha(v2) },
    });
    const ten = checkRule({
      lock: { ...both, 'truth-rule-v10.json': fakeSha(v10) },
      files,
      sha256: fakeSha,
    });
    expect(ten.ok && ten.value.file).toBe('truth-rule-v10.json');

    const changed = checkRule({
      lock: { 'truth-rule-v1.json': fakeSha(v2) },
      files,
      sha256: fakeSha,
    });
    expect(changed.ok ? null : changed.error.code).toBe('grading.rule-unlocked');
    const absent = checkRule({
      lock: { 'truth-rule-v3.json': fakeSha(v1) },
      files,
      sha256: fakeSha,
    });
    expect(absent.ok ? null : absent.error.code).toBe('grading.rule-unlocked');

    const bad = bytesOf({ ...V1, bar: 0 });
    const invalid = checkRule({
      lock: { 'truth-rule-v1.json': fakeSha(bad) },
      files: new Map([['truth-rule-v1.json', bad]]),
      sha256: fakeSha,
    });
    expect(invalid.ok ? null : invalid.error.code).toBe('grading.rule-invalid');
  });
});
