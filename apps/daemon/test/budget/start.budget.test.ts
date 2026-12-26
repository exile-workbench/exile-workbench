// The start budget (S7 R16, AC17): the bundle reaches /status ready: true within 5000 ms, median of 5 fresh and 5 warm starts, p100 printed.
// @layer budget
// eslint-disable-next-line no-restricted-imports -- the test makes its own temp data folders and reads the token there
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
import { createClock, type Clock } from '../../src/adapters/clock.ts';
import { judgeStarts } from './budget-math.ts';
import { skipWhileGameRuns } from './game-closed.ts';

type ChildProcess = ReturnType<typeof spawnTracked>;

const BUNDLE = join(testDaemonDist(), 'daemon.mjs');
const NODE_EXE = fileURLToPath(new URL('../../../../tools/node/node.exe', import.meta.url));
const READY_LINE = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
const START_CEILING_MS = 5000;
const STARTS = 5;
const POLL_MS = 10;
const TEST_TIMEOUT_MS = loadScaledMs(180_000);

type Daemon = {
  readonly child: ChildProcess;
  readonly out: string[];
  readonly exited: Promise<number | null>;
};

const spawnDaemon = (dataDir: string): Daemon => {
  const child = spawnTracked(NODE_EXE, [BUNDLE, '--data-dir', dataDir, '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { child, out, exited };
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

const shutdown = async (daemon: Daemon, port: number, dataDir: string): Promise<void> => {
  const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');
  const response = await loopbackFetch(port, `/shutdown`, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: 'POST',
    headers: { 'x-apt-token': token },
  });
  await response.arrayBuffer();
  expect(response.status).toBe(200);
  expect(await daemon.exited).toBe(0);
};

/** One start: spawn to the first /status with ready: true on the monotonic clock, then the daemon is shut down. */
const timeStart = async (clock: Clock, dataDir: string, daemons: Daemon[]): Promise<number> => {
  const begin = clock.monoMs();
  const daemon = spawnDaemon(dataDir);
  daemons.push(daemon);
  const port = await portOf(daemon);
  while (!(await isReady(port))) {
    await clock.sleep(POLL_MS);
  }
  const elapsed = clock.monoMs() - begin;
  await shutdown(daemon, port, dataDir);
  return elapsed;
};

describe('start budget', () => {
  const folders: string[] = [];
  const daemons: Daemon[] = [];
  const tempFolder = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-budget-start-'));
    folders.push(dir);
    return dir;
  };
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
    '5 fresh and 5 warm starts each have a median at or under 5000 ms',
    async ({ skip }) => {
      await stat(NODE_EXE).catch(() => {
        throw new Error(`${NODE_EXE} is missing: run node scripts/fetch-node.mjs`);
      });
      await skipWhileGameRuns(skip);
      const clock = createClock();
      const fresh: number[] = [];
      for (let i = 0; i < STARTS; i += 1) {
        fresh.push(await timeStart(clock, await tempFolder(), daemons));
      }
      const warmDir = await tempFolder();
      await timeStart(clock, warmDir, daemons); // the unmeasured first start makes the folder warm
      const warm: number[] = [];
      for (let i = 0; i < STARTS; i += 1) {
        warm.push(await timeStart(clock, warmDir, daemons));
      }

      const budgets = [
        judgeStarts('fresh', fresh, START_CEILING_MS),
        judgeStarts('warm', warm, START_CEILING_MS),
      ];
      for (const budget of budgets) {
        process.stdout.write(`${budget.line}\n`);
      }

      expect(budgets.filter((budget) => !budget.ok).map((budget) => budget.line)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
