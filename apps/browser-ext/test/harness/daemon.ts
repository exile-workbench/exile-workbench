// The e2e harness's temp daemon (S32 R19, CR20): the bundle the vitest global setup builds (testDaemonDist), started through spawnTracked on port 0 over a temp data folder, as apps/daemon/test/hub.e2e.test.ts starts it: no local module, never port 17860, never the real data folder. stop ends it and removes the folder. Exports startTempDaemon, withTempDaemon.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnTracked, testDaemonDist } from '@exile-workbench/config/testing';

type Child = ReturnType<typeof spawnTracked>;

export type TempDaemon = {
  readonly port: number;
  /** The daemon's own token (its `daemon-token` file), for the routes that need `x-apt-token`. */
  readonly token: string;
  readonly dataDir: string;
  readonly child: Child;
  /** Everything the daemon wrote to stdout and stderr so far. */
  readonly log: () => string;
  /** Ends the daemon and removes its data folder; a second call does nothing more. */
  readonly stop: () => Promise<void>;
};

const repoRoot = (): string => fileURLToPath(new URL('../../../../', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/u;

const readyPort = async (child: Child, out: readonly string[], exited: Promise<number | null>) =>
  new Promise<number>((resolve, reject) => {
    const check = (): void => {
      const port = READY.exec(out.join(''))?.[1];
      if (port !== undefined) {
        resolve(Number(port));
      }
    };
    child.stdout?.on('data', check);
    check();
    exited.then((code) => {
      reject(new Error(`the temp daemon exited ${String(code)} before ready: ${out.join('')}`));
    }, reject);
  });

/** Starts the built daemon on port 0 over a fresh temp data folder; a failed start ends it before it throws. */
export const startTempDaemon = async (): Promise<TempDaemon> => {
  const dist = testDaemonDist();
  const dataDir = await mkdtemp(join(tmpdir(), 'ew-ext-daemon-'));
  const child = spawnTracked(
    join(repoRoot(), 'tools', 'node', 'node.exe'),
    [join(dist, 'daemon.mjs'), '--data-dir', dataDir, '--port', '0'],
    {
      // The test's own environment, inherited (hub.e2e also drops NODE_PATH, which only widens module lookup).
      cwd: dist,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Tests run side by side: the child check after one of them would end the daemons of the others.
      life: 'driver',
    },
  );
  const out: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  const stop = async (): Promise<void> => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await exited.catch(() => undefined);
    }
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    const port = await readyPort(child, out, exited);
    const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');
    return { port, token, dataDir, child, log: () => out.join(''), stop };
  } catch (error) {
    await stop();
    throw error;
  }
};

/** Runs `use` on a temp daemon and stops it whether `use` answered or threw. */
export const withTempDaemon = async <T>(use: (daemon: TempDaemon) => Promise<T>): Promise<T> => {
  const daemon = await startTempDaemon();
  try {
    return await use(daemon);
  } finally {
    await daemon.stop();
  }
};
