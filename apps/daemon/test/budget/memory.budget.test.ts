// The memory budget (S7 R17, AC18): the bundle's Windows WorkingSet64 after ready plus 60000 ms idle is at or under 150 MB, printed with the value.
// @layer budget
// eslint-disable-next-line no-restricted-imports -- the test makes its own temp data folder and reads the token there
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadScaledMs,
  LOOPBACK_TIMEOUT_MS,
  loopbackFetch,
  spawnTracked,
  testDaemonDist,
} from '@exile-workbench/config/testing';
import { StatusSchema } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createClock } from '../../src/adapters/clock.ts';
import { judgeMemory, parseWorkingSet } from './budget-math.ts';
import { skipWhileGameRuns } from './game-closed.ts';

type ChildProcess = ReturnType<typeof spawnTracked>;

const BUNDLE = join(testDaemonDist(), 'daemon.mjs');
const NODE_EXE = fileURLToPath(new URL('../../../../tools/node/node.exe', import.meta.url));
const READY_LINE = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
const IDLE_MS = 60_000;
const POLL_MS = 10;
const MEMORY_CEILING_MB = 150;
const TEST_TIMEOUT_MS = loadScaledMs(120_000);

type Daemon = {
  readonly child: ChildProcess;
  readonly out: string[];
  readonly exited: Promise<number | null>;
};

const run = (cmd: string, args: readonly string[]): Daemon => {
  const child = spawnTracked(cmd, [...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const out: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { child, out, exited };
};

/** Reads the process WorkingSet64 through a windowless PowerShell. */
const readWorkingSet = async (pid: number): Promise<number> => {
  const ps = run('pwsh', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `(Get-Process -Id ${String(pid)}).WorkingSet64`,
  ]);
  expect(await ps.exited).toBe(0);
  return parseWorkingSet(ps.out.join(''));
};

const portOf = async (daemon: Daemon): Promise<number> =>
  new Promise((resolve, reject) => {
    const check = (): void => {
      const port = READY_LINE.exec(daemon.out.join(''))?.[1];
      if (port !== undefined) {
        resolve(Number(port));
      }
    };
    daemon.child.stdout?.on('data', check);
    check();
    daemon.exited.then((code) => {
      reject(new Error(`daemon exited ${String(code)} before it listened`));
    }, reject);
  });

const isReady = async (port: number): Promise<boolean> => {
  const response = await loopbackFetch(port, `/status`, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
  });
  return response.status === 200 && StatusSchema.parse(await response.json()).ready;
};

describe('memory budget', () => {
  const folders: string[] = [];
  const daemons: Daemon[] = [];
  afterEach(async () => {
    for (const daemon of daemons.splice(0)) {
      if (daemon.child.exitCode === null) {
        daemon.child.kill();
        await daemon.exited;
      }
    }
    await Promise.all(
      folders.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it(
    'the working set after 60000 ms idle is at or under 150 MB',
    async ({ skip }) => {
      await stat(NODE_EXE).catch(() => {
        throw new Error(`${NODE_EXE} is missing: run node scripts/fetch-node.mjs`);
      });
      await skipWhileGameRuns(skip);
      const clock = createClock();
      const dataDir = await mkdtemp(join(tmpdir(), 'ew-budget-memory-'));
      folders.push(dataDir);
      const daemon = run(NODE_EXE, [BUNDLE, '--data-dir', dataDir, '--port', '0']);
      daemons.push(daemon);
      const port = await portOf(daemon);
      while (!(await isReady(port))) {
        await clock.sleep(POLL_MS);
      }
      const pid = daemon.child.pid;
      if (pid === undefined) {
        throw new Error('the daemon has no pid');
      }

      await clock.sleep(IDLE_MS);
      expect(daemon.child.exitCode).toBeNull();
      const judged = judgeMemory(await readWorkingSet(pid), MEMORY_CEILING_MB);
      process.stdout.write(`${judged.line}\n`);

      const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');
      const response = await loopbackFetch(port, `/shutdown`, {
        signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
        method: 'POST',
        headers: { 'x-apt-token': token },
      });
      await response.arrayBuffer();
      expect(await daemon.exited).toBe(0);
      expect(judged.ok, judged.line).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );
});
