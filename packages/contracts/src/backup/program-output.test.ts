// @layer unit. S9 R44 / AC65 and R43: the backup program's output cases and its target cases, the fixtures the Rust program and S10 share.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJsonText } from '../json.ts';
import {
  BACKUP_REASONS,
  BackupLogLineSchema,
  parseProgressLine,
  type BackupReason,
} from './program-output.ts';

const FOLDER = 'packages/contracts/fixtures/backup';

const RULES = [
  'not-absolute',
  'root',
  'is-data-dir',
  'contains-data-dir',
  'under-archive',
  'under-vision',
] as const;

const OutputFixtureSchema = z.strictObject({
  cases: z.array(
    z.strictObject({
      name: z.string(),
      exit: z.union([z.literal(0), z.literal(1), z.literal(2)]),
      stdout: z.array(z.string()),
      stderr: z.array(z.tuple([z.int(), z.string()])),
    }),
  ),
  samples: z.strictObject({ '30': z.string(), '40': z.string(), '50': z.string() }),
  invalidProgress: z.array(z.string()),
});

const TargetFixtureSchema = z.strictObject({
  cases: z.array(
    z.strictObject({
      dir: z.string().min(1),
      dataDir: z.string().min(1),
      rule: z.string().nullable(),
    }),
  ),
});

const readJson = <T>(file: string, schema: z.ZodType<T>): T => {
  const parsed = parseJsonText(readFixture(`${FOLDER}/${file}`));
  if (!parsed.ok) {
    throw new Error(`${file} is not JSON: ${parsed.error}`);
  }
  return schema.parse(parsed.value);
};

const isReason = (event: string): event is BackupReason =>
  BACKUP_REASONS.some((reason) => reason === event);

describe('backup program output', () => {
  it('parseProgressLine parses every stdout line of every case with the last line of an exit-0 case at m/m, answers null for each invalid line, BackupLogLineSchema accepts each sample and every exit-2 case ends in one BACKUP_REASONS event', () => {
    const fixture = readJson('program-output.json', OutputFixtureSchema);
    expect(fixture.cases.map((c) => c.name)).toEqual([
      'fresh',
      'copies',
      'locked',
      'no-source',
      'bad-args',
      'bad-target',
      'full',
      'volume-absent',
      'folder-missing',
      'copy-failed',
    ]);
    for (const c of fixture.cases) {
      const lines = c.stdout.map((line) => parseProgressLine(line));
      expect(lines, c.name).not.toContain(null);
      lines.forEach((p, i) => {
        expect(p, `${c.name} line ${String(i)}`).toEqual({ n: i, m: lines[0]?.m });
      });
      if (c.exit === 0) {
        const last = lines.at(-1);
        expect(last, c.name).toBeDefined();
        expect(last?.n, c.name).toBe(last?.m);
      }
      expect(c.stderr[0], c.name).toEqual([30, 'backup.priority']);
      const reasons = c.stderr.filter(([, event]) => isReason(event));
      if (c.exit === 2) {
        expect(c.stdout, c.name).toEqual([]);
        expect(reasons, c.name).toHaveLength(1);
        expect(c.stderr.at(-1), c.name).toEqual([50, reasons[0]?.[1]]);
      } else {
        expect(reasons, c.name).toEqual([]);
      }
    }
    expect(fixture.invalidProgress).toHaveLength(4);
    for (const line of fixture.invalidProgress) {
      expect(parseProgressLine(line), JSON.stringify(line)).toBeNull();
    }
    for (const [level, line] of Object.entries(fixture.samples)) {
      const parsed = parseJsonText(line);
      expect(parsed.ok, level).toBe(true);
      const result = BackupLogLineSchema.safeParse(parsed.ok ? parsed.value : undefined);
      expect(result.success, level).toBe(true);
      expect(result.data?.level, level).toBe(Number(level));
    }
  });

  it('parseProgressLine refuses an unsafe integer, and the schema refuses an off-contract line', () => {
    expect(parseProgressLine('progress 3/3')).toEqual({ n: 3, m: 3 });
    expect(parseProgressLine('progress 1/99999999999999999')).toBeNull();
    expect(parseProgressLine(' progress 1/2')).toBeNull();
    const good = { level: 30, time: 1, event: 'backup.done', msg: 'x', extra: true };
    expect(BackupLogLineSchema.safeParse(good).success).toBe(true);
    expect(BackupLogLineSchema.safeParse({ ...good, level: 20 }).success).toBe(false);
    expect(BackupLogLineSchema.safeParse({ ...good, time: 1.5 }).success).toBe(false);
    expect(BackupLogLineSchema.safeParse({ ...good, event: 'store.done' }).success).toBe(false);
    expect(
      BackupLogLineSchema.safeParse({ level: 30, time: 1, event: 'backup.done' }).success,
    ).toBe(false);
  });
});

describe('backup target cases', () => {
  it('every case holds a dir, a data dir and either no rule or one of the six rule names, and each rule name has a case', () => {
    const { cases } = readJson('target-cases.json', TargetFixtureSchema);
    const rules: readonly (string | null)[] = [...RULES, null];
    for (const c of cases) {
      expect(rules, c.dir).toContain(c.rule);
    }
    expect(new Set(cases.map((c) => c.rule))).toEqual(new Set(rules));
  });
});
