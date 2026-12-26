// @layer module. S18 R6, R7, AC7, S30 R9, R10, AC11: each game's rule folder's lock names every rule file by the sha256 of its bytes, the committed v1 holds the spec's values, and PoE1's prereg file names its hash.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- AC7 and AC11 read the committed rule folders and edit temp copies of them (S18 R7, S30 R9)
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseJson, parseJsonText } from '@exile-workbench/contracts';
import { TruthRuleSchema } from '@exile-workbench/pricing';

const RULES = fileURLToPath(new URL('../../../../../docs/grading/', import.meta.url));
const PREREG = fileURLToPath(new URL('../../../../../docs/prereg/', import.meta.url));
const RULE_FILE = /^truth-rule-v[1-9]\d*\.json$/;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const lockOf = (dir: string): Record<string, unknown> => {
  const parsed = parseJsonText(readFileSync(join(dir, 'rules.lock.json'), 'utf8'));
  if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) {
    throw new Error(`rules.lock.json in ${dir} is not a JSON object`);
  }
  return Object.fromEntries(Object.entries(parsed.value));
};

/** Every disagreement between the folder's rule files and its lock, each naming its file. */
const lockProblems = (dir: string): readonly string[] => {
  const lock = lockOf(dir);
  const files = readdirSync(dir).filter((name) => RULE_FILE.test(name));
  const problems = files.filter((name) => !(name in lock)).map((name) => `${name}: no lock line`);
  for (const [name, hash] of Object.entries(lock)) {
    if (!files.includes(name)) {
      problems.push(`${name}: a lock line for a missing file`);
    } else if (sha256(readFileSync(join(dir, name))) !== hash) {
      problems.push(`${name}: sha256 differs from the lock`);
    }
  }
  return problems;
};

const withCopy = (rules: string, edit: (dir: string) => void): readonly string[] => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-rules-'));
  try {
    cpSync(rules, dir, { recursive: true });
    edit(dir);
    return lockProblems(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** The committed folder passes, a copy with each kind of disagreement names its file, and v1 holds `values`. */
const expectLocked = (rules: string, values: Readonly<Record<string, unknown>>): void => {
  expect(lockProblems(rules)).toEqual([]);
  const v1 = parseJsonText(readFileSync(join(rules, 'truth-rule-v1.json'), 'utf8'));
  expect(v1.ok && v1.value).toMatchObject({
    id: 'truth-rule-v1',
    bar: 20,
    worst: 40,
    harvestMaxAgeMs: 172_800_000,
    ...values,
  });

  const changed = withCopy(rules, (dir) => {
    const file = join(dir, 'truth-rule-v1.json');
    const bytes = readFileSync(file);
    bytes[10] = (bytes[10] ?? 0) ^ 1;
    writeFileSync(file, bytes);
  });
  expect(changed).toEqual(['truth-rule-v1.json: sha256 differs from the lock']);

  const unlocked = withCopy(rules, (dir) => {
    writeFileSync(join(dir, 'truth-rule-v99.json'), '{}');
  });
  expect(unlocked).toEqual(['truth-rule-v99.json: no lock line']);

  const missing = withCopy(rules, (dir) => {
    rmSync(join(dir, 'truth-rule-v1.json'));
  });
  expect(missing).toEqual(['truth-rule-v1.json: a lock line for a missing file']);
};

describe('rules lock', () => {
  it('the committed folder passes, and a copy with one changed byte, a rule file with no lock line and a lock line for a missing file each fail naming the file', () => {
    expectLocked(RULES, {
      game: 'poe2',
      sources: ['vanish', 'ledger', 'note', 'old-note', 'harvest'],
    });
  });

  it('truth-rule-v2 parses with the gaps of 2 hours and 7 days, 1000 shuffles and v1 values for the rest', () => {
    const text = readFileSync(join(RULES, 'truth-rule-v2.json'), 'utf8');
    const v2 = parseJson(text, TruthRuleSchema, 'TruthRule');
    expect(v2.ok && v2.value).toMatchObject({
      id: 'truth-rule-v2',
      game: 'poe2',
      bar: 20,
      sources: ['vanish', 'ledger', 'note', 'old-note', 'harvest'],
      repeats: {
        minGapMs: 7_200_000,
        maxGapMs: 604_800_000,
        shuffle: { runs: 1000, seed: 1, maxShare: 0.05 },
      },
    });
  });
});

describe('PoE1 rules lock', () => {
  it("docs/grading/poe1 passes its lock, a copy with one changed byte, a rule file with no lock line and a lock line for a missing file each fail naming the file, truth-rule-v1 holds game poe1 and sources vanish, ledger and note, and the prereg file names the rule's sha256", () => {
    const rules = join(RULES, 'poe1');
    expectLocked(rules, { game: 'poe1', sources: ['vanish', 'ledger', 'note'] });

    const prereg = readdirSync(PREREG).filter((name) => name.endsWith('-s30-poe1-truth-rule.md'));
    expect(prereg).toHaveLength(1);
    const text = readFileSync(join(PREREG, prereg[0] ?? ''), 'utf8');
    expect(text).toContain(sha256(readFileSync(join(rules, 'truth-rule-v1.json'))));
    expect(text).toContain('written before `grading-poe1` is first enabled');
  });
});
