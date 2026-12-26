// The daemon as its own node process for the e2e tests (S7, S14, S16): `spawnMainDaemon` spawns src/main.ts, `spawnBundleDaemon` the
// built dist/daemon.mjs on the repo's node, both over a data folder on port 0 keeping their output; `ready` waits for the
// daemon.ready line. Exports Daemon, HURRIED, kept, spawnMainDaemon, spawnBundleDaemon, bundleProgram, ready. Test code only.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnTracked, testDaemonDist } from '@exile-workbench/config/testing';

type ChildProcess = ReturnType<typeof spawnTracked>;

const daemonDir = (): string => fileURLToPath(new URL('../', import.meta.url));
const mainTs = (): string => fileURLToPath(new URL('../src/main.ts', import.meta.url));
const distDir = (): string => testDaemonDist();
const nodeExe = (): string =>
  join(fileURLToPath(new URL('../../../', import.meta.url)), 'tools', 'node', 'node.exe');
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/u;

// Every daemon here lives as long as its file (life): tests run side by side, and the child check after one of them ends
// the daemons of the others.
export type Daemon = {
  readonly child: ChildProcess;
  readonly out: string[];
  readonly err: string[];
  readonly exited: Promise<number | null>;
};

/** A child with its output kept. */
export const kept = (child: ChildProcess): Daemon => {
  const out: string[] = [];
  const err: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => err.push(chunk.toString('utf8')));
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { child, out, err, exited };
};

const HURRY_SCRIPT = `import { hurry } from ${JSON.stringify(new URL('hurried-clock.ts', import.meta.url).href)}; hurry();`;

/** node's flags for a daemon whose clock runs 20 times faster (hurried-clock.ts). */
export const HURRIED: readonly string[] = Object.freeze([
  '--import',
  `data:text/javascript,${encodeURIComponent(HURRY_SCRIPT)}`,
]);

/** src/main.ts on the test's own node. */
export const spawnMainDaemon = (dataDir: string, nodeFlags: readonly string[] = []): Daemon =>
  kept(
    spawnTracked(process.execPath, [...nodeFlags, mainTs(), '--data-dir', dataDir, '--port', '0'], {
      cwd: daemonDir(),
      stdio: ['ignore', 'pipe', 'pipe'],
      life: 'driver',
    }),
  );

/** How a program of the bundle in `dist` runs: on the repo's node, with the test's environment minus NODE_PATH. */
export const bundleProgram = (dist: string) =>
  ({
    node: nodeExe(),
    options: {
      cwd: dist,
      // eslint-disable-next-line no-restricted-properties -- the child gets the test's own environment minus the pnpm shim's NODE_PATH: a bundle that needs it is not self-contained
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_PATH')),
    },
  }) as const;

/** The bundle the vitest global setup builds, or a copy of it in `dist`. */
export const spawnBundleDaemon = (
  dataDir: string,
  dist = distDir(),
  nodeFlags: readonly string[] = [],
): Daemon => {
  const { node, options } = bundleProgram(dist);
  return kept(
    spawnTracked(
      node,
      [...nodeFlags, join(dist, 'daemon.mjs'), '--data-dir', dataDir, '--port', '0'],
      { ...options, stdio: ['ignore', 'pipe', 'pipe'], life: 'driver' },
    ),
  );
};

/** The port of its daemon.ready line; rejects when the daemon exits first. */
export const ready = async (daemon: Daemon): Promise<number> =>
  new Promise((resolve, reject) => {
    const check = (): void => {
      const port = READY.exec(daemon.out.join(''))?.[1];
      if (port !== undefined) {
        resolve(Number(port));
      }
    };
    daemon.child.stdout?.on('data', check);
    check();
    daemon.exited.then((code) => {
      reject(new Error(`exit ${String(code)} before ready: ${daemon.err.join('')}`));
    }, reject);
  });
