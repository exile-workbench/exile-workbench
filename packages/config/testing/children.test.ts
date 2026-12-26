// @layer module. AC23: a nested vitest run whose test or afterAll hook leaves a node.exe child running fails, names the child's pid, and the child is gone afterwards.
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { spawnTracked } from './children.ts';
import { loadScaledMs } from './calibration.ts';

const childrenPath = fileURLToPath(new URL('./children.ts', import.meta.url));
const vitestCli = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));

const leakingTest = (): string =>
  [
    `import { writeFileSync } from 'node:fs';`,
    `import { spawnTracked } from ${JSON.stringify(pathToFileURL(childrenPath).href)};`,
    `it('leaves a node.exe child running', () => {`,
    `  const child = spawnTracked(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });`,
    `  writeFileSync(new URL('./pid.txt', import.meta.url), String(child.pid));`,
    `  expect(child.pid).toBeTypeOf('number');`,
    `});`,
    '',
  ].join('\n');

// The child starts in an afterAll hook, after the last afterEach check ran.
const leakingAfterAll = (): string =>
  [
    `import { writeFileSync } from 'node:fs';`,
    `import { spawnTracked } from ${JSON.stringify(pathToFileURL(childrenPath).href)};`,
    `afterAll(() => {`,
    `  const child = spawnTracked(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });`,
    `  writeFileSync(new URL('./pid-after-all.txt', import.meta.url), String(child.pid));`,
    `});`,
    `it('passes', () => {`,
    `  expect(1).toBe(1);`,
    `});`,
    '',
  ].join('\n');

// The test passes: only the check after the file sees that nobody stopped the child.
const leakingDriver = (): string =>
  leakingTest()
    .replace("stdio: 'ignore'", "stdio: 'ignore', life: 'driver'")
    .replace('./pid.txt', './pid-driver.txt');

// The driver has killed its child and nobody has seen the exit yet: no forgotten child.
const killingDriver = (): string =>
  leakingDriver()
    .replace('  expect(child.pid)', '  child.kill();\n  expect(child.pid)')
    .replace('./pid-driver.txt', './pid-killed.txt');

// Two tests on one child with the life of its file: the second one still finds it.
const sharingTests = (): string =>
  [
    `import { writeFileSync } from 'node:fs';`,
    `import { spawnTracked } from ${JSON.stringify(pathToFileURL(childrenPath).href)};`,
    `let child;`,
    `it('starts it', () => {`,
    `  child = spawnTracked(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', life: 'file' });`,
    `  writeFileSync(new URL('./pid-shared.txt', import.meta.url), String(child.pid));`,
    `  child.once('exit', () => writeFileSync(new URL('./ended.txt', import.meta.url), 'seen'));`,
    `  expect(child.pid).toBeTypeOf('number');`,
    `});`,
    `it('finds it running', () => {`,
    `  expect(() => process.kill(child.pid, 0)).not.toThrow();`,
    `  expect(child.exitCode).toBe(null);`,
    `});`,
    '',
  ].join('\n');

// A plain object: the temp folder cannot resolve the vitest package.
const nestedConfig = (): string =>
  `export default { test: { globals: true, setupFiles: [${JSON.stringify(childrenPath)}] } };\n`;

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
      return false;
    }
    throw new Error(`cannot probe pid ${String(pid)}`, { cause: error });
  }
};

const runNestedSuite = async (
  root: string,
): Promise<{ readonly code: number | null; readonly output: string }> => {
  const child = spawnTracked(
    process.execPath,
    [vitestCli, 'run', '--root', root, '--config', join(root, 'vitest.config.mjs')],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  const exitArgs: unknown[] = await once(child, 'exit');
  const code = exitArgs[0];
  return { code: typeof code === 'number' ? code : null, output };
};

describe('children', () => {
  it(
    'a test that leaves a node.exe child running fails the suite naming its pid',
    { timeout: loadScaledMs(30000) },
    async () => {
      // Given a suite whose only test starts a long-running node.exe child through spawnTracked and never ends it
      const root = mkdtempSync(join(tmpdir(), 'ew-children-'));
      try {
        writeFileSync(join(root, 'leak.test.ts'), leakingTest());
        writeFileSync(join(root, 'leak-after-all.test.ts'), leakingAfterAll());
        writeFileSync(join(root, 'leak-driver.test.ts'), leakingDriver());
        writeFileSync(join(root, 'vitest.config.mjs'), nestedConfig());

        // When the suite runs with children.ts as its setup file
        const { code, output } = await runNestedSuite(root);

        // Then the run fails, the failure names the leaked child's pid, and that child no longer runs
        const pid = Number(readFileSync(join(root, 'pid.txt'), 'utf8'));
        expect(Number.isInteger(pid), output).toBe(true);
        expect(code, output).toBe(1);
        expect(output).toContain(`a test left child processes running: pid ${String(pid)}.`);
        expect(isAlive(pid)).toBe(false);
        const afterAllPid = Number(readFileSync(join(root, 'pid-after-all.txt'), 'utf8'));
        expect(Number.isInteger(afterAllPid), output).toBe(true);
        expect(output).toContain(
          `a test left child processes running: pid ${String(afterAllPid)}.`,
        );
        expect(isAlive(afterAllPid)).toBe(false);
        const driverPid = Number(readFileSync(join(root, 'pid-driver.txt'), 'utf8'));
        expect(Number.isInteger(driverPid), output).toBe(true);
        expect(output).toContain(`that their driver stops: pid ${String(driverPid)}.`);
        expect(isAlive(driverPid)).toBe(false);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it(
    'a child its driver has killed is not left behind, whether its exit was seen or not',
    { timeout: loadScaledMs(30_000) },
    async () => {
      const root = mkdtempSync(join(tmpdir(), 'ew-children-'));
      try {
        writeFileSync(join(root, 'killed.test.ts'), killingDriver());
        writeFileSync(join(root, 'vitest.config.mjs'), nestedConfig());

        const { code, output } = await runNestedSuite(root);

        expect(code, output).toBe(0);
        expect(output).toContain('1 passed');
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it(
    'a child with the life of its file serves every test of it and is gone after the last',
    { timeout: loadScaledMs(30000) },
    async () => {
      const root = mkdtempSync(join(tmpdir(), 'ew-children-'));
      try {
        writeFileSync(join(root, 'shared.test.ts'), sharingTests());
        writeFileSync(join(root, 'vitest.config.mjs'), nestedConfig());

        const { code, output } = await runNestedSuite(root);

        const pid = Number(readFileSync(join(root, 'pid-shared.txt'), 'utf8'));
        expect(code, output).toBe(0);
        expect(output).toContain('2 passed');
        expect(Number.isInteger(pid), output).toBe(true);
        expect(isAlive(pid)).toBe(false);
        // Seen by the worker itself: the guard ended the child, not vitest with the worker.
        expect(existsSync(join(root, 'ended.txt'))).toBe(true);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});
