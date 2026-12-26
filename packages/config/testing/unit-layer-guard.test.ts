// @layer module. TS-TEST-22: a nested vitest run with the unit-layer guard as setup file: a unit file's real timer, child process, socket connect and disk write throw the named error, a module file runs them, and fake timers keep working and hand the guard back.
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { spawnTracked } from './children.ts';
import { loadScaledMs } from './calibration.ts';

const guardPath = fileURLToPath(new URL('./unit-layer-guard.ts', import.meta.url));
const vitestCli = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));

const IMPORTS = [
  `import { ChildProcess, spawn, spawnSync, exec, execFile, execFileSync, fork } from 'node:child_process';`,
  `import { appendFileSync, chmod, chmodSync, chownSync, constants, copyFileSync, createWriteStream, lchownSync, lutimesSync, mkdirSync, mkdtempDisposableSync, mkdtempSync, openSync, closeSync, readFileSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';`,
  `import { chmod as chmodP, mkdtempDisposable, open, utimes as utimesP, writeFile, mkdir } from 'node:fs/promises';`,
  `import { connect, createServer, Socket } from 'node:net';`,
  `import { createServer as createHttpServer } from 'node:http';`,
  `import { createSocket } from 'node:dgram';`,
  `import { promisify } from 'node:util';`,
  `import { Worker } from 'node:worker_threads';`,
  `import { once } from 'node:events';`,
  `import timers from 'node:timers';`,
  `import { setTimeout as sleep, setImmediate as hop, setInterval as ticks, scheduler } from 'node:timers/promises';`,
  `const here = (name) => new URL(name, import.meta.url);`,
  `const tmpPrefix = () => here('t-').pathname.slice(1);`,
] as const;

// Each case: a name, the operation, and the text the unit-layer error names.
const OPS: readonly (readonly [string, string, string])[] = [
  ['setTimeout', `setTimeout(() => {}, 1)`, 'the real setTimeout'],
  ['setInterval', `clearInterval(setInterval(() => {}, 1000))`, 'the real setInterval'],
  ['setImmediate', `setImmediate(() => {})`, 'the real setImmediate'],
  // The module forms of the timers.
  ['timers.setTimeout', `timers.setTimeout(() => {}, 1)`, 'node:timers.setTimeout'],
  ['timers.setInterval', `timers.setInterval(() => {}, 1000)`, 'node:timers.setInterval'],
  ['timers.setImmediate', `timers.setImmediate(() => {})`, 'node:timers.setImmediate'],
  ['timers/promises setTimeout', `await sleep(1)`, 'node:timers/promises.setTimeout'],
  ['timers/promises setImmediate', `await hop()`, 'node:timers/promises.setImmediate'],
  ['timers/promises setInterval', `ticks(1000)`, 'node:timers/promises.setInterval'],
  ['scheduler.wait', `await scheduler.wait(1)`, 'node:timers/promises.scheduler.wait'],
  ['scheduler.yield', `await scheduler.yield()`, 'node:timers/promises.scheduler.yield'],
  ['spawn', `spawn(process.execPath, ['-e', ''])`, 'child_process.spawn'],
  ['spawnSync', `spawnSync(process.execPath, ['-e', ''])`, 'child_process.spawnSync'],
  ['exec', `exec('echo')`, 'child_process.exec'],
  ['execFileSync', `execFileSync(process.execPath, ['-e', ''])`, 'child_process.execFileSync'],
  ['fork', `fork('-e')`, 'child_process.fork'],
  ['net.connect', `connect(9, '127.0.0.1')`, 'a socket connect'],
  ['Socket.connect', `new Socket().connect(9, '127.0.0.1')`, 'a socket connect'],
  ['writeFileSync', `writeFileSync(here('w.txt'), 'x')`, 'fs.writeFileSync'],
  ['appendFileSync', `appendFileSync(here('a.txt'), 'x')`, 'fs.appendFileSync'],
  ['mkdirSync', `mkdirSync(here('d'))`, 'fs.mkdirSync'],
  ['mkdtempSync', `mkdtempSync(here('t-').pathname.slice(1))`, 'fs.mkdtempSync'],
  ['rmSync', `rmSync(here('none'), { force: true })`, 'fs.rmSync'],
  ['unlinkSync', `unlinkSync(here('none'))`, 'fs.unlinkSync'],
  ['renameSync', `renameSync(here('none'), here('none2'))`, 'fs.renameSync'],
  ['copyFileSync', `copyFileSync(here('none'), here('none2'))`, 'fs.copyFileSync'],
  ['openSync w', `openSync(here('o.txt'), 'w')`, 'fs.openSync for write'],
  ['createWriteStream', `createWriteStream(here('s.txt'))`, 'fs.createWriteStream'],
  ['promises.writeFile', `await writeFile(here('p.txt'), 'x')`, 'fs.promises.writeFile'],
  ['promises.mkdir', `await mkdir(here('pd'))`, 'fs.promises.mkdir'],
  ['promises.open w', `await open(here('po.txt'), 'a')`, 'fs.promises.open for write'],
  // Review round: each case below went through the first guard.
  [
    'Worker',
    `new Worker('const { workerData } = require("node:worker_threads"); require("node:fs").writeFileSync(workerData, "x")', { eval: true, workerData: tmpPrefix() + 'w.txt' }).unref()`,
    'worker_threads.Worker',
  ],
  ['net listen', `createServer().listen(0, '127.0.0.1').unref()`, 'a server listen'],
  ['http listen', `createHttpServer().listen(0, '127.0.0.1').unref()`, 'a server listen'],
  ['dgram bind', `createSocket('udp4').bind(0).unref()`, 'a dgram socket bind'],
  [
    'dgram send',
    `const s = createSocket('udp4'); s.unref(); s.send('x', 9, '127.0.0.1')`,
    'a dgram socket send',
  ],
  [
    'ChildProcess.spawn',
    `new ChildProcess().spawn({ file: process.execPath, args: [process.execPath, '-e', ''], stdio: 'ignore' })`,
    'child_process.ChildProcess.spawn',
  ],
  ['AbortSignal.timeout', `AbortSignal.timeout(10)`, 'AbortSignal.timeout'],
  ['promisify(setTimeout)', `await promisify(setTimeout)(1)`, 'the real setTimeout'],
  [
    'promisify(execFile)',
    `await promisify(execFile)(process.execPath, ['-e', ''])`,
    'child_process.execFile',
  ],
  ['mkdtempDisposableSync', `mkdtempDisposableSync(tmpPrefix())`, 'fs.mkdtempDisposableSync'],
  [
    'promises.mkdtempDisposable',
    `await mkdtempDisposable(tmpPrefix())`,
    'fs.promises.mkdtempDisposable',
  ],
  ['utimesSync', `utimesSync(here('none'), 1, 1)`, 'fs.utimesSync'],
  ['lutimesSync', `lutimesSync(here('none'), 1, 1)`, 'fs.lutimesSync'],
  ['promises.utimes', `await utimesP(here('none'), 1, 1)`, 'fs.promises.utimes'],
  ['chmodSync', `chmodSync(here('none'), 0o644)`, 'fs.chmodSync'],
  ['chmod', `chmod(here('none'), 0o644, () => {})`, 'fs.chmod'],
  ['promises.chmod', `await chmodP(here('none'), 0o644)`, 'fs.promises.chmod'],
  ['chownSync', `chownSync(here('none'), 0, 0)`, 'fs.chownSync'],
  ['lchownSync', `lchownSync(here('none'), 0, 0)`, 'fs.lchownSync'],
  [
    'openSync O_TRUNC',
    `openSync(here('unit.test.mjs.copy'), constants.O_RDONLY | constants.O_TRUNC)`,
    'fs.openSync for write',
  ],
] as const;

const refusalCase = ([name, op, what]: readonly [string, string, string]): string => {
  const title = JSON.stringify(`refuses ${name}`);
  const message = JSON.stringify(
    `unit-layer test touched ${what}. Fix: pass a fake through deps, or relabel the file @layer module`,
  );
  return `it(${title}, async () => { await expect((async () => { ${op}; })()).rejects.toThrow(${message}); });`;
};

const unitFile = (): string =>
  [
    '// @layer unit. The guard refuses each operation.',
    ...IMPORTS,
    ...OPS.map(refusalCase),
    `it('reads disk', () => { expect(readFileSync(here('unit.test.mjs'), 'utf8')).toContain('@layer unit'); closeSync(openSync(here('unit.test.mjs'), 'r')); });`,
    `it('fake timers work and hand the guard back', () => {`,
    `  vi.useFakeTimers();`,
    `  let fired = 0;`,
    `  setTimeout(() => { fired += 1; }, 50);`,
    `  setInterval(() => { fired += 10; }, 100);`,
    `  vi.advanceTimersByTime(100);`,
    `  vi.useRealTimers();`,
    `  expect(fired).toBe(11);`,
    `  expect(() => setTimeout(() => {}, 1)).toThrow('unit-layer test touched the real setTimeout');`,
    `});`,
    '',
  ].join('\n');

// The same operations under @layer module run (the failing child_process and fs calls fail for their own reasons).
const moduleFile = (): string =>
  [
    '// @layer module. The guard lets every operation through.',
    ...IMPORTS,
    `it('runs a timer, a child, a connect and a write', async () => {`,
    `  await new Promise((done) => setTimeout(done, 1));`,
    `  expect(await sleep(1, 'slept')).toBe('slept');`,
    `  await hop();`,
    `  await new Promise((done) => timers.setImmediate(done));`,
    `  expect(spawnSync(process.execPath, ['-e', '']).status).toBe(0);`,
    `  const socket = new Socket(); socket.on('error', () => {}); socket.connect(9, '127.0.0.1'); socket.destroy();`,
    `  writeFileSync(here('m.txt'), 'x');`,
    `  await writeFile(here('m2.txt'), 'y');`,
    `  expect(readFileSync(here('m.txt'), 'utf8') + readFileSync(here('m2.txt'), 'utf8')).toBe('xy');`,
    `  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening'); server.close();`,
    `  const udp = createSocket('udp4'); udp.bind(0, '127.0.0.1'); await once(udp, 'listening'); udp.close();`,
    `  const worker = new Worker('1', { eval: true }); expect((await once(worker, 'exit'))[0]).toBe(0);`,
    `  expect(AbortSignal.timeout(1000).aborted).toBe(false);`,
    // Review W3: timers/promises.setInterval is an async generator function, its wrap keeps call, bind and apply.
    `  expect([typeof ticks.call, typeof ticks.bind, typeof ticks.apply]).toEqual(['function', 'function', 'function']);`,
    `});`,
    // W2: the guard keeps util.promisify.custom, so promisify gives the same result shape as without it.
    `it('promisify(execFile) and promisify(setTimeout) behave as without the guard', async () => {`,
    `  const { stdout } = await promisify(execFile)(process.execPath, ['-e', 'process.stdout.write("hi")']);`,
    `  expect(stdout).toBe('hi');`,
    `  expect(await promisify(setTimeout)(1, 'v')).toBe('v');`,
    `  expect(await promisify(setImmediate)('w')).toBe('w');`,
    `  expect(setTimeout.name).toBe('setTimeout');`,
    `});`,
    '',
  ].join('\n');

// Code under test that catches the guard's error and then waits forever: the timeout names the refusal.
const SWALLOWED_TITLE = 'a swallowed refusal is named when the test then fails';
const swallowedFile = (): string =>
  [
    '// @layer unit. The code under test catches the guard error, then the test hangs.',
    `import { setImmediate as hop } from 'node:timers/promises';`,
    `it(${JSON.stringify(SWALLOWED_TITLE)}, { timeout: 200 }, async () => {`,
    // As the store writer's loop: the call throws, the caller's catch logs and goes on.
    `  try { await hop(); } catch { /* logged and dropped */ }`,
    `  await new Promise(() => undefined);`,
    `});`,
    '',
  ].join('\n');

const nestedConfig = (): string =>
  `export default { test: { globals: true, setupFiles: [${JSON.stringify(guardPath)}] } };\n`;

type Outcome = { readonly passed: number; readonly failed: readonly string[] };

const listOf = (owner: unknown, key: string): readonly unknown[] => {
  const value: unknown = typeof owner === 'object' && owner !== null ? Reflect.get(owner, key) : [];
  return Array.isArray(value) ? value : [];
};
const textOf = (owner: unknown, key: string): string =>
  typeof owner === 'object' && owner !== null ? String(Reflect.get(owner, key)) : '';

const runNestedSuite = async (root: string): Promise<number | null> => {
  const child = spawnTracked(
    process.execPath,
    [
      vitestCli,
      'run',
      '--root',
      root,
      '--config',
      join(root, 'vitest.config.mjs'),
      '--reporter=json',
      `--outputFile=${join(root, 'report.json')}`,
    ],
    { stdio: 'ignore' },
  );
  const exitArgs: unknown[] = await once(child, 'exit');
  const code = exitArgs[0];
  return typeof code === 'number' ? code : null;
};

/** Every test of vitest's json report: how many passed, and each other one with its failure. */
const readReport = (path: string): Outcome => {
  // eslint-disable-next-line no-restricted-properties -- vitest's own json report, read field by field below
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const tests = listOf(parsed, 'testResults').flatMap((f) => listOf(f, 'assertionResults'));
  const passed = tests.filter((t) => textOf(t, 'status') === 'passed');
  const failed = tests
    .filter((t) => !passed.includes(t))
    .map((t) => `${textOf(t, 'title')}: ${listOf(t, 'failureMessages').map(String).join(' | ')}`);
  return { passed: passed.length, failed };
};

describe('unit-layer guard', () => {
  it(
    'throws the named error in a unit file and lets a module file run the same operations',
    { timeout: loadScaledMs(60000) },
    async () => {
      // Given a unit-layer file that runs each guarded operation, and a module-layer file that runs them for real
      const root = mkdtempSync(join(tmpdir(), 'ew-unit-guard-'));
      try {
        writeFileSync(join(root, 'unit.test.mjs'), unitFile());
        writeFileSync(join(root, 'module.test.mjs'), moduleFile());
        writeFileSync(join(root, 'swallowed.test.mjs'), swallowedFile());
        writeFileSync(join(root, 'vitest.config.mjs'), nestedConfig());

        // When the suite runs with the unit-layer guard as its setup file
        const code = await runNestedSuite(root);

        // Then each unit operation threw the named error and the module file ran them; the one failure is the
        // swallowed refusal, and its report names what the guard refused
        const { passed, failed } = readReport(join(root, 'report.json'));
        expect(failed).toHaveLength(1);
        expect(failed[0]).toContain(SWALLOWED_TITLE);
        expect(failed[0]).toContain(
          'unit-layer test touched node:timers/promises.setImmediate and the code under test caught the error. Fix: pass a fake through deps, or relabel the file @layer module',
        );
        // OPS, then the unit file's read and fake-timer tests, then the module file's two tests.
        expect(passed).toBe(OPS.length + 4);
        expect(code).toBe(1);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});
