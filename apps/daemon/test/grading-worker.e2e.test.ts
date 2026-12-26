// @layer e2e. S18 R29, AC28: the bundle the vitest global setup builds keeps DuckDB out of daemon.mjs, ships grading-worker.mjs with its rule folder, and the worker on the pinned node.exe grades a seeded temp data folder into one report.
// eslint-disable-next-line no-restricted-imports -- AC28 reads the built dist/ and its own temp data folder's report
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs, spawnTracked, testDaemonDist } from '@exile-workbench/config/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { seedState } from './grading-seed.ts';

const DIST = testDaemonDist();
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const NODE_EXE = join(REPO, 'tools', 'node', 'node.exe');
const RUN_TIMEOUT_MS = loadScaledMs(120_000);

const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

type ChildRun = { readonly code: number | null; readonly stderr: string };

/** The worker to its end, windowless (spawnTracked). */
const runWorker = async (dataDir: string): Promise<ChildRun> =>
  new Promise((done, fail) => {
    const child = spawnTracked(
      NODE_EXE,
      [
        join(DIST, 'grading-worker.mjs'),
        '--data-dir',
        dataDir,
        '--game',
        'poe2',
        '--league',
        'Dawn',
        '--rules',
        join(DIST, 'grading'),
      ],
      { cwd: DIST, stdio: ['ignore', 'ignore', 'pipe'] },
    );
    const err: string[] = [];
    child.stderr?.on('data', (chunk: Buffer) => err.push(chunk.toString('utf8')));
    child.once('error', fail);
    child.once('close', (code) => {
      done({ code, stderr: err.join('') });
    });
  });

describe('grading worker bundle', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
  });

  it(
    'dist/daemon.mjs holds no @duckdb/, dist/grading-worker.mjs and dist/grading/rules.lock.json exist, and the worker under the pinned node.exe over a seeded temp data folder exits 0 and writes one report',
    async (context) => {
      if (!(await exists(NODE_EXE))) {
        // eslint-disable-next-line vitest/no-disabled-tests -- AC28: no pinned node.exe is 'did not run', a skip naming the path, never a pass
        context.skip(`did not run: ${NODE_EXE} is missing (node scripts/fetch-node.mjs)`);
        return;
      }
      expect(await readFile(join(DIST, 'daemon.mjs'), 'utf8')).not.toContain('@duckdb/');
      expect(await exists(join(DIST, 'grading-worker.mjs'))).toBe(true);
      expect(await exists(join(DIST, 'grading', 'rules.lock.json'))).toBe(true);

      const dataDir = await mkdtemp(join(tmpdir(), 'ew-grading-e2e-'));
      dirs.push(dataDir);
      seedState(dataDir, {});
      const run = await runWorker(dataDir);
      expect(run.code, run.stderr).toBe(0);
      expect(run.stderr.trim().split('\n').at(-1)).toContain('grading.report');
      const reports = await readdir(join(dataDir, 'grading', 'poe2'));
      expect(reports.filter((name) => name.endsWith('.json'))).toHaveLength(1);
      expect(reports).toHaveLength(1);
    },
    RUN_TIMEOUT_MS,
  );
});
