// The vitest globalSetup that builds the daemon bundle once per run, before any test file: the budget tests and the e2e files read testDaemonDist() and build nothing, so no test depends on another file's order. Exports setup and runNode (build-extension.ts runs the extension build through it).
// eslint-disable-next-line no-restricted-imports -- spawnTracked cannot load here: children.ts registers afterEach on import, and a globalSetup runs outside any test runner
import { spawn } from 'node:child_process';
// eslint-disable-next-line no-restricted-imports -- the setup checks the pinned node.exe before the build
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { runReadsDaemon } from '../../../scripts/landing/daemon-readers.mjs';
import { daemonDistFolder } from './daemon-dist.ts';

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    (error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return false;
      }
      throw error;
    },
  );

// vitest 5 crashes while printing an error a globalSetup throws (its source-map step), so the reason goes to stderr first.
const fail = (message: string): never => {
  process.stderr.write(`build-daemon: ${message}\n`);
  throw new Error(message);
};

/** Runs one node script with `args` to its end, failing the run with its output when it exits non-zero. */
export const runNode = async (step: {
  readonly name: string;
  readonly script: string;
  readonly args?: readonly string[];
  readonly cwd: string;
}): Promise<void> => {
  const child = spawn(process.execPath, [step.script, ...(step.args ?? [])], {
    cwd: step.cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output: string[] = [];
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString('utf8')));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  if (code !== 0) {
    fail(`${step.name} exited ${String(code)}:\n${output.join('')}`);
  }
};

/** Projects whose files read no built daemon: a run of these alone builds none, and works where its sources' submodules are not. */
const WITHOUT_DAEMON = ['pob-e2e'] as const;

/**
 * Builds the EE2 core bundle when its key changed (S6 R14), then the daemon from the tree under test into daemonDistFolder(),
 * failing the run with the failing step's output, and tells the tests it is there.
 */
export const setup = async (project: Pick<TestProject, 'provide' | 'vitest'>): Promise<void> => {
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  if (
    project.vitest.projects.every(({ name }) => WITHOUT_DAEMON.some((none) => none === name)) ||
    !(await runReadsDaemon(repo, process.argv.slice(2)))
  ) {
    return;
  }
  const app = join(repo, 'apps', 'daemon');
  const nodeExe = join(repo, 'tools', 'node', 'node.exe');
  if (!(await exists(nodeExe))) {
    fail(`${nodeExe} is missing, the daemon build needs it: run node scripts/fetch-node.mjs`);
  }
  await runNode({
    name: 'the EE2 core bundle (bundle-ee2-core.ts)',
    script: join(repo, 'packages', 'game-data', 'build', 'bundle-ee2-core.ts'),
    cwd: repo,
  });
  await runNode({
    name: 'the daemon build (tsdown)',
    script: join(app, 'node_modules', 'tsdown', 'dist', 'run.mjs'),
    args: ['--out-dir', daemonDistFolder()],
    cwd: app,
  });
  project.provide('testDaemonBuilt', true);
};
