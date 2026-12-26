// @layer module. S30 R8, AC9, D-S30-2: a PoE2 and a PoE1 grading run started together on one data folder, each sweeping and writing its own scratch folder only.
// eslint-disable-next-line no-restricted-imports -- the runs read and write a temp data folder (S18 constraints)
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
// eslint-disable-next-line no-restricted-imports -- the spy wraps the functions the run calls and records each path (S30 AC9)
import { access, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Game } from '@exile-workbench/contracts';
import { snapshotStateFile } from '@exile-workbench/store';
import { openReadConnection } from '@exile-workbench/store/duckdb';
import { seedState } from '../../../../test/grading-seed.ts';
import { runGrading, type RunDeps } from './run.ts';

const RULES = fileURLToPath(new URL('../../../../../../docs/grading/', import.meta.url));
const NOW = Date.UTC(2026, 10, 30, 6, 9, 3);
const RULE_DIRS = { poe1: join(RULES, 'poe1'), poe2: RULES } as const;

/** The run's fs, every path it is handed recorded. */
const recordingFs = (seen: string[]): NonNullable<RunDeps['fs']> => {
  const note = <T>(path: string, result: T): T => {
    seen.push(path);
    return result;
  };
  return {
    access: async (path) => note(path, access(path)),
    mkdir: async (path, o) => note(path, mkdir(path, o)),
    readdir: async (path) => note(path, readdir(path)),
    rename: async (from, to) => note(to, note(from, rename(from, to))),
    rm: async (path, o) => note(path, rm(path, o)),
    writeFile: async (path, text) => note(path, writeFile(path, text)),
  };
};

const depsOf = (
  dataDir: string,
  game: Game,
  out: { readonly seen: string[]; readonly stderr: string[] },
): RunDeps => ({
  argv: [
    ...['--data-dir', dataDir, '--game', game],
    ...['--league', 'Mercenaries', '--rules', RULE_DIRS[game]],
  ],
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
    out.stderr.push(line);
  },
  setPriority: () => undefined,
  fs: recordingFs(out.seen),
  snapshot: async (input) => {
    out.seen.push(input.source, input.dest);
    return snapshotStateFile(input);
  },
  openRead: (path, clocks, logger) => {
    out.seen.push(path);
    return openReadConnection(path, clocks, logger);
  },
});

describe('grading scratch per game', () => {
  it('a PoE2 run and a PoE1 run started together on one fixture data folder each clean and write only their own scratch folder, a spy fs records no PoE2 operation under grading\\poe1 and no PoE1 operation under grading\\tmp, and both reports are written', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-grading-scratch-'));
    try {
      const dataDir = join(dir, 'data');
      copyFileSync(seedState(dataDir, {}), join(dataDir, 'state-poe1.db'));
      const scratch = {
        poe1: join(dataDir, 'grading', 'poe1', 'tmp'),
        poe2: join(dataDir, 'grading', 'tmp'),
      } as const;
      // A stale file in each scratch folder: each run sweeps its own.
      for (const tmp of Object.values(scratch)) {
        mkdirSync(tmp, { recursive: true });
        writeFileSync(join(tmp, 'stale.db'), 'stale');
      }
      const poe1 = { seen: [], stderr: [] };
      const poe2 = { seen: [], stderr: [] };
      const exits = await Promise.all([
        runGrading(depsOf(dataDir, 'poe2', poe2)),
        runGrading(depsOf(dataDir, 'poe1', poe1)),
      ]);
      expect([exits, poe1.stderr.length, poe2.stderr.length]).toEqual([[0, 0], 1, 1]);

      const under = (seen: readonly string[], folder: string): readonly string[] =>
        seen.filter((path) => !relative(join(dataDir, folder), path).startsWith('..'));
      expect(under(poe2.seen, join('grading', 'poe1'))).toEqual([]);
      expect(under(poe2.seen, 'state-poe1.db')).toEqual([]);
      expect(under(poe1.seen, join('grading', 'tmp'))).toEqual([]);
      expect(under(poe1.seen, join('grading', 'poe2'))).toEqual([]);
      expect(under(poe1.seen, 'state-poe2.db')).toEqual([]);
      // The positive control: each run's own sweep was recorded.
      expect(poe2.seen).toContain(join(scratch.poe2, 'stale.db'));
      expect(poe1.seen).toContain(join(scratch.poe1, 'stale.db'));

      expect([readdirSync(scratch.poe1), readdirSync(scratch.poe2)]).toEqual([[], []]);
      const report = '20261130T060903Z-0123abcd.json';
      expect(readdirSync(join(dataDir, 'grading', 'poe2'))).toEqual([report]);
      expect(new Set(readdirSync(join(dataDir, 'grading', 'poe1')))).toEqual(
        new Set([report, 'tmp']),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
