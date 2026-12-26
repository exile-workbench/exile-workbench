// The truth rule (S18 R6, R7): the schema of docs/grading/truth-rule-v<n>.json (PoE1's in docs/grading/poe1/, S30 R9) and the pure lock check that picks the rule a run grades under.
import { z } from 'zod';
import {
  GameSchema,
  parseJson,
  parseWith,
  type Game,
  type Result,
} from '@exile-workbench/contracts';
import { MAX_SEED, type ShuffleRule } from './chance.ts';

/** The closed list of truth sources R16-R21 implement. A rule file's `sources` picks and orders them (D-S18-8). */
const TRUTH_SOURCES = ['vanish', 'ledger', 'note', 'old-note', 'harvest'] as const;

type TruthSource = (typeof TRUTH_SOURCES)[number];

/** Rule v2 (R31-R33): how far apart two searches of one body are compared, and the shuffles a grade must beat. */
type RepeatRule = {
  readonly minGapMs: number;
  readonly maxGapMs: number;
  readonly shuffle: ShuffleRule;
};

export type TruthRule = {
  readonly id: string;
  readonly game: Game;
  readonly bar: number;
  readonly worst: number;
  readonly harvestMaxAgeMs: number;
  readonly sources: readonly TruthSource[];
  readonly text: string;
  /** Absent = rule v1: the vanish truth is the median vanished ask of `market_vanishes`, no shuffles. */
  readonly repeats?: RepeatRule;
};

const RepeatRuleSchema = z
  .strictObject({
    minGapMs: z.int().min(1),
    maxGapMs: z.int().min(1),
    shuffle: z.strictObject({
      runs: z.int().min(1),
      seed: z.int().min(1).max(MAX_SEED),
      maxShare: z.number().positive().max(1),
    }),
  })
  .refine((r) => r.minGapMs <= r.maxGapMs, { error: 'minGapMs is over maxGapMs' });

export const TruthRuleSchema: z.ZodType<TruthRule> = z
  .strictObject({
    id: z.string().regex(/^truth-rule-v[1-9]\d*$/),
    game: GameSchema,
    bar: z.int().min(1),
    worst: z.int().min(1),
    harvestMaxAgeMs: z.int().min(0),
    sources: z.array(z.enum(TRUTH_SOURCES)).min(1),
    text: z.string().min(1),
    repeats: RepeatRuleSchema.exactOptional(),
  })
  .refine((r) => r.repeats === undefined || r.game === 'poe2', {
    error: 'repeats reads the PoE2 archive, a poe1 rule has none',
    path: ['repeats'],
  });

const LockSchema = z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/));

export type RuleRefusal = {
  readonly code: 'grading.rule-unlocked' | 'grading.rule-invalid';
  readonly detail: string;
};

export type CheckedRule = {
  readonly rule: TruthRule;
  readonly file: string;
  readonly sha256: string;
};

const RULE_FILE = /^truth-rule-v([1-9]\d*)\.json$/;

const versionOf = (file: string): number => Number(RULE_FILE.exec(file)?.[1] ?? '0');

const unlocked = (detail: string): Result<never, RuleRefusal> => ({
  ok: false,
  error: { code: 'grading.rule-unlocked', detail },
});

const invalid = (detail: string): Result<never, RuleRefusal> => ({
  ok: false,
  error: { code: 'grading.rule-invalid', detail },
});

/** The highest-numbered rule file the lock names: its bytes must hash to the lock line and parse by TruthRuleSchema (R7). */
export const checkRule = (input: {
  readonly lock: unknown;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly sha256: (bytes: Uint8Array) => string;
}): Result<CheckedRule, RuleRefusal> => {
  const lock = parseWith(LockSchema, 'RulesLock', input.lock);
  if (!lock.ok) {
    return invalid(`rules.lock.json: ${lock.error.issues.map((i) => i.message).join('; ')}`);
  }
  const names = Object.keys(lock.value).filter((name) => RULE_FILE.test(name));
  const file = names.toSorted((a, b) => versionOf(b) - versionOf(a))[0];
  if (file === undefined) {
    return unlocked('rules.lock.json names no truth-rule-v<n>.json');
  }
  const bytes = input.files.get(file);
  if (bytes === undefined) {
    return unlocked(`${file}: the lock names it, the folder lacks it`);
  }
  const sha256 = input.sha256(bytes);
  if (sha256 !== lock.value[file]) {
    return unlocked(`${file}: sha256 ${sha256} is not the lock's ${String(lock.value[file])}`);
  }
  const rule = parseJson(new TextDecoder().decode(bytes), TruthRuleSchema, 'TruthRule');
  if (!rule.ok) {
    const issues = rule.error.issues.map((i) => [i.path.join('.'), i.message].join(' '));
    return invalid(`${file}: ${issues.join('; ')}`);
  }
  if (`${rule.value.id}.json` !== file) {
    return invalid(`${file}: id ${rule.value.id} is not the file's name`);
  }
  return { ok: true, value: { rule: rule.value, file, sha256 } };
};
