// @layer module. S30 R6, R10, D-S30P-6: grading-poe1's spec is grading-poe2's but the name, the game and the rule folder, and it is disabled with no PoE1 league or no shipped lock.
// eslint-disable-next-line no-restricted-imports -- the shipped lock is a file of a temp rule folder (S30 R10)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LeagueIdSchema, type LeagueId } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { gradingJobSpec, poe1GradingJobSpec } from './grading-job.ts';

const MERCENARIES = LeagueIdSchema.parse('Mercenaries');

describe('grading-poe1 spec', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** A rule folder as the bundle ships it, PoE2's lock in it; PoE1's only when asked. */
  const rulesFolder = (locks: { readonly poe1: boolean }): string => {
    const rules = mkdtempSync(join(tmpdir(), 'ew-grading-rules-'));
    dirs.push(rules);
    mkdirSync(join(rules, 'poe1'));
    writeFileSync(join(rules, 'rules.lock.json'), '{}');
    if (locks.poe1) {
      writeFileSync(join(rules, 'poe1', 'rules.lock.json'), '{}');
    }
    return rules;
  };

  it("grading-poe1 takes grading-poe2's values but name and game, with --game poe1 and the PoE1 rule folder, and needs a PoE1 league and the switch", () => {
    const state: { league: LeagueId | null; on: boolean } = { league: MERCENARIES, on: true };
    const rules = rulesFolder({ poe1: true });
    const base = {
      dataDir: 'D:\\ew\\data',
      paths: { entry: 'D:\\ew\\grading-worker.mjs', rules },
      execPath: 'node.exe',
      league: () => state.league,
      enabled: () => state.on,
    } as const;
    const { command, enabled, ...values } = poe1GradingJobSpec(base);
    const { command: poe2Command, enabled: poe2Enabled, ...poe2 } = gradingJobSpec(base);
    expect(values).toEqual({ ...poe2, name: 'grading-poe1', game: 'poe1' });
    expect([command.exe, command.timeoutMs]).toEqual([poe2Command.exe, poe2Command.timeoutMs]);
    expect(command.args()).toEqual([
      'D:\\ew\\grading-worker.mjs',
      '--data-dir',
      'D:\\ew\\data',
      '--game',
      'poe1',
      '--league',
      'Mercenaries',
      '--rules',
      join(rules, 'poe1'),
    ]);
    expect([enabled(), poe2Enabled()]).toEqual([true, true]);
    state.league = null;
    expect(enabled()).toBe(false);
    state.league = MERCENARIES;
    state.on = false;
    expect(enabled()).toBe(false);
  });

  it("with no rules.lock.json in the PoE1 rule folder the job is disabled, PoE2's lock never standing in", () => {
    const spec = poe1GradingJobSpec({
      dataDir: 'D:\\ew\\data',
      paths: { entry: 'D:\\ew\\grading-worker.mjs', rules: rulesFolder({ poe1: false }) },
      execPath: 'node.exe',
      league: () => MERCENARIES,
      enabled: () => true,
    });
    expect(spec.enabled()).toBe(false);
  });
});
