// @layer module. S18 R3-R5, R7, R12, AC3-AC5, AC7, AC13: the grading run over a temp data folder, every port injected.
// eslint-disable-next-line no-restricted-imports -- the run reads and writes a temp data folder and a copy of the rule folder (S18 constraints)
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseJsonText } from '@exile-workbench/contracts';
import { openReadConnection } from '@exile-workbench/store/duckdb';
import { seedState } from '../../../../test/grading-seed.ts';
import { runGrading, type RunDeps } from './run.ts';

const RULES = fileURLToPath(new URL('../../../../../../docs/grading/', import.meta.url));
const NOW = Date.UTC(2026, 9, 31, 6, 9, 3);

type Harness = {
  readonly dataDir: string;
  readonly rules: string;
  readonly events: string[];
  readonly stdout: string[];
  readonly stderr: string[];
  readonly deps: (over?: Partial<RunDeps>) => RunDeps;
};

const withData = async (body: (h: Harness) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-grading-run-'));
  const dataDir = join(dir, 'data');
  const rules = join(dir, 'rules');
  cpSync(RULES, rules, { recursive: true });
  const events: string[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const deps = (over: Partial<RunDeps> = {}): RunDeps => ({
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
    stdout: (line) => {
      events.push(line);
      stdout.push(line);
    },
    stderr: (line) => {
      stderr.push(line);
    },
    setPriority: (p) => {
      events.push(`priority ${String(p)}`);
    },
    ...over,
  });
  try {
    await body({ dataDir, rules, events, stdout, stderr, deps });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const jsonOf = (line: string): unknown => {
  const parsed = parseJsonText(line);
  return parsed.ok ? parsed.value : null;
};

const codes = (stderr: readonly string[]): readonly string[] =>
  stderr.map((l) => {
    const o = jsonOf(l);
    return typeof o === 'object' && o !== null && 'code' in o ? String(o.code) : '';
  });

const PROGRESS = [
  'progress 1/5',
  'progress 2/5',
  'progress 3/5',
  'progress 4/5',
  'progress 5/5',
] as const;

describe('runGrading', () => {
  it('a full run prints exactly progress 1/5 to progress 5/5 on stdout and only JSON lines with a numeric level on stderr', async () => {
    await withData(async (h) => {
      seedState(h.dataDir, {});
      expect(await runGrading(h.deps())).toBe(0);
      expect(h.stdout).toEqual(PROGRESS);
      expect(h.stderr.length).toBeGreaterThan(0);
      for (const line of h.stderr) {
        const o = jsonOf(line);
        expect(
          typeof o === 'object' && o !== null && 'level' in o && typeof o.level === 'number',
        ).toBe(true);
      }
    });
  });

  it('setPriority is called with PRIORITY_LOW before the first progress line, and a refusal is one warn', async () => {
    await withData(async (h) => {
      seedState(h.dataDir, {});
      expect(await runGrading(h.deps())).toBe(0);
      expect(h.events[0]).toBe(`priority ${String(constants.priority.PRIORITY_LOW)}`);
      expect(h.events[1]).toBe('progress 1/5');
      expect(codes(h.stderr)).not.toContain('grading.priority');
      const refusing = h.deps({
        runId: () => 'ffff0000ffff0000ffff0000ffff0000',
        setPriority: () => {
          throw new Error('EACCES');
        },
      });
      expect(await runGrading(refusing)).toBe(0);
      expect(codes(h.stderr).filter((c) => c === 'grading.priority')).toHaveLength(1);
    });
  });

  it('a stale snapshot and folder in grading/tmp are gone after step 1, and a throwing step 4 exits 1 with the snapshot copy removed', async () => {
    await withData(async (h) => {
      seedState(h.dataDir, {});
      const tmp = join(h.dataDir, 'grading', 'tmp');
      mkdirSync(join(tmp, 'old-folder'), { recursive: true });
      writeFileSync(join(tmp, 'state-poe2-old.db'), 'stale');
      let atStep1: readonly string[] = ['unread'];
      const watching = h.deps({
        stdout: (line) => {
          if (line === 'progress 1/5') {
            atStep1 = readdirSync(tmp);
          }
        },
      });
      expect(await runGrading(watching)).toBe(0);
      expect(atStep1).toEqual([]);

      let copy = '';
      const throwing = h.deps({
        runId: () => 'ffff0000ffff0000ffff0000ffff0000',
        // A connection whose handle is closed: step 4's first read throws.
        openRead: (path, clocks, logger) => {
          copy = path;
          const conn = openReadConnection(path, clocks, logger);
          if (conn.ok) {
            conn.value.db.close();
          }
          return conn;
        },
      });
      expect(await runGrading(throwing)).toBe(1);
      expect(codes(h.stderr).at(-1)).toBe('grading.failed');
      expect(h.stdout.at(-1)).toBe('progress 3/5');
      expect(copy).not.toBe('');
      expect(existsSync(copy)).toBe(false);
      expect(existsSync(join(tmp, 'duckdb'))).toBe(false);
    });
  });

  it('M2 review C-W1: a throwing close() and a throwing rm at exit are grading.cleanup warns, the exit code stays, and grading.report stays the last stderr line', async () => {
    await withData(async (h) => {
      seedState(h.dataDir, {});
      const ebusy = async (): Promise<void> =>
        Promise.reject(
          Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }),
        );
      const failing = h.deps({
        rm: ebusy,
        openRead: (path, clocks, logger) => {
          const conn = openReadConnection(path, clocks, logger);
          return conn.ok
            ? {
                ok: true,
                value: {
                  ...conn.value,
                  close: () => {
                    conn.value.close();
                    throw new Error('close failed');
                  },
                },
              }
            : conn;
        },
      });
      expect(await runGrading(failing)).toBe(0);
      const all = codes(h.stderr);
      expect(all.at(-1)).toBe('grading.report');
      expect(all.filter((c) => c === 'grading.cleanup')).toHaveLength(3);
      for (const line of h.stderr) {
        const o = jsonOf(line);
        expect(typeof o === 'object' && o !== null && 'level' in o).toBe(true);
      }

      rmSync(join(h.dataDir, 'state-poe2.db'));
      const before = h.stderr.length;
      expect(
        await runGrading(h.deps({ runId: () => 'ffff0000ffff0000ffff0000ffff0000', rm: ebusy })),
      ).toBe(2);
      const second = codes(h.stderr.slice(before));
      expect(second).toContain('grading.snapshot');
      expect(second).toContain('grading.cleanup');
      expect(second).not.toContain('grading.report');
    });
  });

  it('a rules folder whose newest rule differs from its lock exits 2 with grading.rule-unlocked and writes no report', async () => {
    await withData(async (h) => {
      seedState(h.dataDir, {});
      const file = join(h.rules, 'truth-rule-v2.json');
      writeFileSync(file, readFileSync(file, 'utf8').replace('"bar": 20', '"bar": 21'));
      expect(await runGrading(h.deps())).toBe(2);
      expect(codes(h.stderr)).toContain('grading.rule-unlocked');
      expect(h.stdout).toEqual([]);
      expect(existsSync(join(h.dataDir, 'grading', 'poe2'))).toBe(false);
    });
  });

  it('an absent state-poe2.db exits 2 with grading.snapshot, and an open spy sees the live path opened only by snapshotStateFile', async () => {
    await withData(async (h) => {
      expect(await runGrading(h.deps())).toBe(2);
      expect(codes(h.stderr)).toContain('grading.snapshot');

      seedState(h.dataDir, {});
      const opened: string[] = [];
      const spying = h.deps({
        openRead: (path, clocks, logger) => {
          opened.push(path);
          return openReadConnection(path, clocks, logger);
        },
      });
      expect(await runGrading(spying)).toBe(0);
      expect(opened).toEqual([
        join(h.dataDir, 'grading', 'tmp', 'state-poe2-0123abcd4567ef890123abcd4567ef89.db'),
      ]);
      expect(opened).not.toContain(join(h.dataDir, 'state-poe2.db'));
    });
  });
});
