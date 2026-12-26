// @layer unit. S18 R1, R2, AC1: the grading child job's spec and the module's settings section.
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, type LeagueId } from '@exile-workbench/contracts';
import { gradingJobSpec } from './grading-job.ts';
import { GradingSettingsSchema } from './settings.ts';

const DAWN = LeagueIdSchema.parse('Dawn');
const PATHS = { entry: 'D:\\ew\\grading-worker.mjs', rules: 'D:\\ew\\grading' } as const;

describe('gradingJobSpec', () => {
  it("with {} settings and a league the spec holds R1's values, exe process.execPath and R2's args, and with a null league or enabled false the job reads disabled", () => {
    const state: { league: LeagueId | null; on: boolean } = { league: DAWN, on: true };
    const spec = gradingJobSpec({
      dataDir: 'D:\\ew\\data',
      paths: PATHS,
      execPath: process.execPath,
      league: () => state.league,
      enabled: () => state.on,
    });
    const { command, enabled, ...values } = spec;
    expect(values).toEqual({
      kind: 'child',
      name: 'grading-poe2',
      game: 'poe2',
      intervalMs: 86_400_000,
      ceilingMs: 86_400_000,
      jitter: 0.1,
      standDownMs: 3_600_000,
      degradedAfterMs: 259_200_000,
      presence: { policy: 'only-while-closed', unknown: 'pause' },
      gatedRetryMs: 60_000,
      warmUpMs: 900_000,
    });
    expect(command.exe).toBe(process.execPath);
    expect(command.timeoutMs).toBe(1_800_000);
    expect(command.args()).toEqual([
      PATHS.entry,
      '--data-dir',
      'D:\\ew\\data',
      '--game',
      'poe2',
      '--league',
      'Dawn',
      '--rules',
      PATHS.rules,
    ]);
    expect(enabled()).toBe(true);
    state.league = null;
    expect(enabled()).toBe(false);
    state.league = DAWN;
    state.on = false;
    expect(enabled()).toBe(false);
  });
});

describe('GradingSettingsSchema', () => {
  it('{} parses to enabled true and an unknown member is refused', () => {
    expect(GradingSettingsSchema.parse({})).toEqual({ enabled: true });
    expect(GradingSettingsSchema.safeParse({ enabled: true, extra: 1 }).success).toBe(false);
  });
});
