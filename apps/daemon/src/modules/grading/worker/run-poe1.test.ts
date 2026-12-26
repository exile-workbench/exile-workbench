// @layer module. S30 R7, R9, R10, AC8, AC11 (the run half): the grading run for PoE1 over a temp data folder, every port injected.
// eslint-disable-next-line no-restricted-imports -- the run reads and writes a temp data folder and a copy of the rule folder (S18 constraints)
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseJson } from '@exile-workbench/contracts';
import { GradeReportSchema } from '@exile-workbench/pricing';
import { snapshotStateFile } from '@exile-workbench/store';
import { openReadConnection } from '@exile-workbench/store/duckdb';
import { z } from 'zod';
import { checkRow, seedState, writeArchive } from '../../../../test/grading-seed.ts';
import { runGrading, type RunDeps } from './run.ts';

const RULES = fileURLToPath(new URL('../../../../../../docs/grading/', import.meta.url));
const NOW = Date.UTC(2026, 10, 30, 6, 9, 3);
const RUN_ID = '0123abcd4567ef890123abcd4567ef89';

type Harness = {
  readonly dataDir: string;
  /** A copy of docs/grading, PoE1's rules under poe1. */
  readonly rules: string;
  readonly stderr: string[];
  readonly deps: (over?: Partial<RunDeps>) => RunDeps;
};

const withData = async (body: (h: Harness) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-grading-run-poe1-'));
  const dataDir = join(dir, 'data');
  const rules = join(dir, 'rules');
  cpSync(RULES, rules, { recursive: true });
  const stderr: string[] = [];
  const deps = (over: Partial<RunDeps> = {}): RunDeps => ({
    argv: [
      ...['--data-dir', dataDir, '--game', 'poe1'],
      ...['--league', 'Mercenaries', '--rules', join(rules, 'poe1')],
    ],
    now: () => NOW,
    clocks: {
      nowMs: () => NOW,
      monoMs: () => 0,
      yieldMacrotask: async () => Promise.resolve(),
      setTimeout: (fn) => (fn(), () => undefined),
    },
    yieldMacrotask: async () => Promise.resolve(),
    runId: () => RUN_ID,
    stdout: () => undefined,
    stderr: (line) => {
      stderr.push(line);
    },
    setPriority: () => undefined,
    ...over,
  });
  try {
    await body({ dataDir, rules, stderr, deps });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const LineSchema = z.looseObject({
  code: z.string(),
  detail: z.string().optional(),
  file: z.string().optional(),
});

const lastLine = (stderr: readonly string[]): z.infer<typeof LineSchema> =>
  LineSchema.parse(
    (() => {
      const parsed = parseJson(stderr.at(-1) ?? '', LineSchema, 'LogLine');
      return parsed.ok ? parsed.value : null;
    })(),
  );

/** A state-poe1.db with `rows`, no state-poe2.db. */
const seedPoe1 = (dataDir: string, rows: Parameters<typeof seedState>[1]): void => {
  renameSync(seedState(dataDir, rows), join(dataDir, 'state-poe1.db'));
};

describe('grading worker poe1', () => {
  it('--game poe1 on a fixture data folder reads only state-poe1.db and archive\\poe1, copies to grading\\poe1\\tmp\\state-poe1-<runId>.db, writes one report under grading\\poe1, and leaves grading\\poe2 unchanged', async () => {
    await withData(async (h) => {
      seedPoe1(h.dataDir, {
        price_checks: [checkRow({ ts: 1, league: 'Mercenaries', rulesV: 2 }), checkRow({ ts: 2 })],
      });
      // A PoE2 file the run must not open: its bytes are no database.
      writeFileSync(join(h.dataDir, 'state-poe2.db'), 'not a database');
      writeArchive(h.dataDir, 'trade/2026-10-01.jsonl', ['{"v":1}']);
      cpSync(join(h.dataDir, 'archive', 'poe2'), join(h.dataDir, 'archive', 'poe1'), {
        recursive: true,
      });
      mkdirSync(join(h.dataDir, 'grading', 'poe2'), { recursive: true });
      writeFileSync(join(h.dataDir, 'grading', 'poe2', 'old.json'), '{}');
      const sources: string[] = [];
      const opened: string[] = [];
      const exit = await runGrading(
        h.deps({
          snapshot: async (input) => {
            sources.push(input.source, input.dest);
            return snapshotStateFile(input);
          },
          openRead: (path, clocks, logger) => {
            opened.push(path);
            return openReadConnection(path, clocks, logger);
          },
        }),
      );
      expect([exit, lastLine(h.stderr).code]).toEqual([0, 'grading.report']);
      const copy = join(h.dataDir, 'grading', 'poe1', 'tmp', `state-poe1-${RUN_ID}.db`);
      expect(sources).toEqual([join(h.dataDir, 'state-poe1.db'), copy]);
      expect(opened).toEqual([copy]);
      expect(readdirSync(join(h.dataDir, 'grading', 'poe1', 'tmp'))).toEqual([]);
      expect(new Set(readdirSync(join(h.dataDir, 'archive', 'poe1', 'trade')))).toEqual(
        new Set(['2026-10-01.jsonl', '2026-10-01.parquet']),
      );
      expect(readdirSync(join(h.dataDir, 'archive', 'poe2', 'trade'))).toEqual([
        '2026-10-01.jsonl',
      ]);
      expect(new Set(readdirSync(join(h.dataDir, 'grading')))).toEqual(new Set(['poe1', 'poe2']));
      expect(readdirSync(join(h.dataDir, 'grading', 'poe2'))).toEqual(['old.json']);
      const file = join(h.dataDir, 'grading', 'poe1', '20261130T060903Z-0123abcd.json');
      expect(lastLine(h.stderr).file).toBe(file);
      const report = parseJson(readFileSync(file, 'utf8'), GradeReportSchema, 'GradeReport');
      expect(report.ok && report.value).toMatchObject({
        game: 'poe1',
        league: 'Mercenaries',
        window: { byStatus: { ok: 1 }, exported: 0 },
        sampleSize: 0,
        graded: false,
        arms: [
          {
            arm: 'rules-v2',
            sources: [
              { source: 'vanish', counts: { market: 0, scan: 0, scanUnpaired: 0 } },
              { source: 'ledger' },
              { source: 'note' },
            ],
          },
        ],
      });
    });
  });

  it('an absent state-poe1.db exits 2 with grading.snapshot beside a healthy state-poe2.db', async () => {
    await withData(async (h) => {
      seedState(h.dataDir, {});
      expect(await runGrading(h.deps())).toBe(2);
      expect(lastLine(h.stderr).code).toBe('grading.snapshot');
      expect(existsSync(join(h.dataDir, 'grading', 'poe2'))).toBe(false);
    });
  });
});

describe('grading worker poe1 rules', () => {
  it("with the PoE1 rules.lock.json absent the run exits 2 naming the lock, and with a rule file's bytes changed exits 2 naming the file", async () => {
    await withData(async (h) => {
      seedPoe1(h.dataDir, {});
      const file = join(h.rules, 'poe1', 'truth-rule-v1.json');
      const bytes = readFileSync(file, 'utf8');
      writeFileSync(file, bytes.replace('"bar": 20', '"bar": 21'));
      expect(await runGrading(h.deps())).toBe(2);
      expect(lastLine(h.stderr)).toMatchObject({ code: 'grading.rule-unlocked' });
      expect(lastLine(h.stderr).detail).toContain('truth-rule-v1.json');

      writeFileSync(file, bytes);
      rmSync(join(h.rules, 'poe1', 'rules.lock.json'));
      expect(await runGrading(h.deps())).toBe(2);
      expect(lastLine(h.stderr)).toMatchObject({ code: 'grading.rule-unlocked' });
      expect(lastLine(h.stderr).detail).toContain('rules.lock.json');
      expect(readdirSync(join(h.dataDir, 'grading', 'poe1'))).toEqual(['tmp']);
    });
  });

  it("D-S30X-4: a rule of the other game exits 2 naming both, in either game's run, with no report", async () => {
    await withData(async (h) => {
      seedPoe1(h.dataDir, {});
      seedState(h.dataDir, {});
      const run = async (game: string, rules: string): Promise<number> =>
        runGrading(
          h.deps({
            argv: [
              ...['--data-dir', h.dataDir, '--game', game],
              ...['--league', 'Mercenaries', '--rules', rules],
            ],
          }),
        );
      expect(await run('poe1', h.rules)).toBe(2);
      expect(lastLine(h.stderr)).toMatchObject({
        code: 'grading.rule-invalid',
        detail: 'truth-rule-v2.json: a poe2 rule, the run grades poe1',
      });
      expect(await run('poe2', join(h.rules, 'poe1'))).toBe(2);
      expect(lastLine(h.stderr).detail).toBe(
        'truth-rule-v1.json: a poe1 rule, the run grades poe2',
      );
      expect(existsSync(join(h.dataDir, 'grading', 'poe2'))).toBe(false);
      expect(readdirSync(join(h.dataDir, 'grading', 'poe1'))).toEqual(['tmp']);
    });
  });
});
