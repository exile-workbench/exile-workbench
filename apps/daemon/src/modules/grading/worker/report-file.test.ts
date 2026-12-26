// @layer module. S18 R26, R27, R33, AC26, AC31: one report file per run under grading\poe2, its schema, its rule hash and the last stderr line.
// eslint-disable-next-line no-restricted-imports -- AC26 reads the report the run writes into a temp data folder (S18 constraints)
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseJsonText } from '@exile-workbench/contracts';
import { GradeReportSchema } from '@exile-workbench/pricing';
import { checkRow, seedState } from '../../../../test/grading-seed.ts';
import { writeReport } from './report-file.ts';
import { runGrading } from './run.ts';

const RULES = fileURLToPath(new URL('../../../../../../docs/grading/', import.meta.url));
const NOW = Date.UTC(2026, 9, 31, 6, 9, 3);

const jsonOf = (text: string): unknown => {
  const parsed = parseJsonText(text);
  return parsed.ok ? parsed.value : null;
};

const lockSha = (): string => {
  const lock = jsonOf(readFileSync(join(RULES, 'rules.lock.json'), 'utf8'));
  return typeof lock === 'object' && lock !== null && 'truth-rule-v2.json' in lock
    ? String(lock['truth-rule-v2.json'])
    : '';
};

const run = async (dataDir: string, rules: string, stderr: string[]): Promise<number> =>
  runGrading({
    argv: ['--data-dir', dataDir, '--game', 'poe2', '--league', 'Dawn', '--rules', rules],
    now: () => NOW,
    clocks: {
      nowMs: () => NOW,
      monoMs: () => 0,
      yieldMacrotask: async () => Promise.resolve(),
      setTimeout: (fn) => (fn(), () => undefined),
    },
    yieldMacrotask: async () => Promise.resolve(),
    runId: () => '0123abcd4567ef890123abcd4567ef89',
    stdout: () => undefined,
    stderr: (line) => {
      stderr.push(line);
    },
    setPriority: () => undefined,
  });

describe('writeReport', () => {
  it("one runStamp.json under grading/poe2, grading/tmp empty after the rename, the schema parse passes with the lock's sha256, the last stderr line is grading.report, and an empty data folder writes graded false and exits 0", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-grading-report-'));
    try {
      const rules = join(dir, 'rules');
      cpSync(RULES, rules, { recursive: true });
      const dataDir = join(dir, 'data');
      seedState(dataDir, {
        price_checks: [checkRow({ ts: 1 }), checkRow({ ts: 2, status: 'no-market', low: null })],
      });
      const stderr: string[] = [];
      expect(await run(dataDir, rules, stderr)).toBe(0);
      const names = readdirSync(join(dataDir, 'grading', 'poe2'));
      expect(names).toEqual(['20261031T060903Z-0123abcd.json']);
      expect(readdirSync(join(dataDir, 'grading', 'tmp'))).toEqual([]);
      const report = GradeReportSchema.parse(
        jsonOf(readFileSync(join(dataDir, 'grading', 'poe2', names[0] ?? ''), 'utf8')),
      );
      expect(report.rule).toEqual({ file: 'truth-rule-v2.json', sha256: lockSha() });
      expect(report.sampleSize).toBe(
        report.arms.flatMap((a) => a.sources).reduce((n, s) => n + s.pairs, 0),
      );
      expect(report.graded).toBe(false);
      expect(report.window).toEqual({ byStatus: { ok: 1, 'no-market': 1 }, exported: 0 });
      const last = jsonOf(stderr.at(-1) ?? '{}');
      expect(last).toMatchObject({
        level: 30,
        code: 'grading.report',
        sha256: lockSha(),
        sampleSize: 0,
        graded: false,
      });

      await expect(
        writeReport({ dataDir, stamp: '20261031T060903Z-0123abcd', report }),
      ).rejects.toThrow(/never rewritten/);

      const empty = join(dir, 'empty');
      seedState(empty, {});
      expect(await run(empty, rules, [])).toBe(0);
      expect(readdirSync(join(empty, 'grading', 'poe2'))).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the run's report prints each source's score beside the shuffled one its rule asks for, and no verdict when one price fits every note", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-grading-report-'));
    try {
      const note = 'Item Class: Rings\nRarity: Rare\nDoom Loop\n--------\nNote: ~b/o 40 chaos';
      seedState(dir, {
        price_checks: Array.from({ length: 20 }, (_, i) => checkRow({ ts: i + 1, text: note })),
      });
      expect(await run(dir, RULES, [])).toBe(0);
      const folder = join(dir, 'grading', 'poe2');
      const report = GradeReportSchema.parse(
        jsonOf(readFileSync(join(folder, readdirSync(folder)[0] ?? ''), 'utf8')),
      );
      const notes = report.arms.flatMap((a) => a.sources).find((s) => s.pairs === 20);
      expect(notes?.pooled).toEqual({
        n: 20,
        decided: false,
        chance: { score: 1, shuffled: 1, shuffledAtLeast: 1 },
      });
      expect(report.graded).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
