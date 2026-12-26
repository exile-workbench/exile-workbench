// @layer e2e. The daemon stop as a real process (S7 R5, R8, R9, AC7, AC10): POST /shutdown behind the token, the drain and the 503 while stopping, the fatal path.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folders
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  LOOPBACK_TIMEOUT_MS,
  loadScaledMs,
  loopbackFetch,
  spawnTracked,
} from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type Daemon, kept, spawnBundleDaemon } from './spawned-daemon.ts';

const DAEMON_DIR = fileURLToPath(new URL('../', import.meta.url));
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
const TEST_TIMEOUT_MS = 40_000;
// S7 AC7's 6000 ms, the healthy path (every closer settles). The enforced ceiling past it is S7 R8's closer bounds,
// asserted on a fake clock in src/compose-stop.test.ts. This assert is the spec's bound at factor 1
// (outside the gate) and a hang guard under the gate's load factor.
const STOP_BOUND_MS = loadScaledMs(6000);
// The deadline on the child's exit event: the hang guard plus a load margin.
const LOAD_MARGIN_MS = 5000;
const EXIT_WAIT_MS = STOP_BOUND_MS + LOAD_MARGIN_MS;
const UNAUTHORIZED = { ok: false, error: 'missing or wrong X-APT-Token' } as const;
const STOPPING = { ok: false, error: 'service stopping', reason: 'stopping' } as const;

const launch = (nodeArgs: readonly string[]): Daemon =>
  kept(
    spawnTracked(process.execPath, nodeArgs, {
      cwd: DAEMON_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Tests run side by side: the child check after one of them would end the daemons of the others.
      life: 'driver',
    }),
  );

// A daemon with one more module after the registry's own, defined by `source` (a defineModule argument).
const startPlanted = (dataDir: string, source: string): Daemon => {
  const url = (name: string): string => JSON.stringify(pathToFileURL(join(SRC, name)).href);
  const script = [
    `import { runMain } from ${url('compose.ts')};`,
    `import { defineModule } from ${url('define-module.ts')};`,
    `import { MODULES } from ${url('modules.ts')};`,
    `const planted = defineModule(${source});`,
    `const code = await runMain({ argv: ${JSON.stringify(['--data-dir', dataDir, '--port', '0'])}, localAppData: undefined, mainDir: ${JSON.stringify(SRC)}, modules: [...MODULES, planted], build: { version: '0.0.0', revision: 'test' }, trade: { transports: [] }, http: async () => Promise.reject(new Error('no network in tests')), gameData: { dir: ${JSON.stringify(SRC)}, bundleUrl: new URL(${url('no-ee2-core.mjs')}) }, io: { stdout: (t) => { process.stdout.write(t); }, stderr: (t) => { process.stderr.write(t); } } });`,
    'process.exit(code);',
  ].join('\n');
  return launch(['--input-type=module', '-e', script]);
};

const waitFor = async (daemon: Daemon, pattern: RegExp): Promise<string> =>
  new Promise((resolve, reject) => {
    const check = (): void => {
      const match = pattern.exec(daemon.out.join(''));
      if (match !== null) {
        resolve(match[1] ?? match[0]);
      }
    };
    daemon.child.stdout?.on('data', check);
    check();
    daemon.exited.then((code) => {
      reject(new Error(`exit ${String(code)} before ${String(pattern)}: ${daemon.err.join('')}`));
    }, reject);
  });

const ready = async (daemon: Daemon): Promise<number> => Number(await waitFor(daemon, READY));

const call = async (
  port: number,
  request: { readonly method: 'GET' | 'POST'; readonly path: string; readonly token?: string },
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const response = await loopbackFetch(port, request.path, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: request.method,
    headers: request.token === undefined ? {} : { 'x-apt-token': request.token },
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

type Shape = {
  readonly name: string;
  readonly contentType: string | undefined;
  readonly body: string | undefined;
};

// The request shapes clients send to a route that reads no body (R8). fetch adds no Content-Type
// when one is given or there is no body, and sends Content-Length 0 for an empty one.
const SHAPES = [
  { name: 'no body, no Content-Type', contentType: undefined, body: undefined },
  { name: 'application/json, empty', contentType: 'application/json', body: '' },
  {
    name: 'application/x-www-form-urlencoded, empty',
    contentType: 'application/x-www-form-urlencoded',
    body: '',
  },
  { name: 'text/plain, empty', contentType: 'text/plain', body: '' },
  { name: 'application/json, {}', contentType: 'application/json', body: '{}' },
] as const satisfies readonly Shape[];

const shapedShutdown = async (
  port: number,
  token: string,
  shape: Shape,
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const headers: Record<string, string> = { 'x-apt-token': token };
  if (shape.contentType !== undefined) {
    headers['content-type'] = shape.contentType;
  }
  const response = await loopbackFetch(port, `/shutdown`, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: 'POST',
    headers,
    ...(shape.body === undefined ? {} : { body: shape.body }),
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};
// PowerShell's default POST (Invoke-RestMethod sends application/x-www-form-urlencoded, no body).
const pwshShutdown = async (port: number, token: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const command = `Invoke-RestMethod -Method Post -Uri http://127.0.0.1:${String(port)}/shutdown -Headers @{ 'X-APT-Token' = '${token}' } | ConvertTo-Json -Compress`;
    const child = spawnTracked('pwsh', ['-NoProfile', '-NonInteractive', '-Command', command], {
      stdio: ['ignore', 'pipe', 'pipe'],
      life: 'driver',
    });
    const out: string[] = [];
    child.stdout?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => out.push(chunk.toString('utf8')));
    child.once('error', reject);
    child.once('close', () => {
      resolve(out.join('').trim());
    });
  });

const tokenOf = async (dataDir: string): Promise<string> =>
  readFile(join(dataDir, 'daemon-token'), 'ascii');

const shutdown = async (daemon: Daemon, port: number, dataDir: string): Promise<number | null> => {
  await call(port, { method: 'POST', path: '/shutdown', token: await tokenOf(dataDir) });
  return daemon.exited;
};

// A held daemon.lock would keep the next start waiting 10 s, then store-locked: ready proves it is free.
const lockIsFree = async (dataDir: string): Promise<boolean> => {
  const next = spawnBundleDaemon(dataDir);
  const port = await ready(next);
  expect(await shutdown(next, port, dataDir)).toBe(0);
  return true;
};

const within = async <T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> => {
  const signal = AbortSignal.timeout(ms);
  const timedOut = new Promise<'timeout'>((resolve) => {
    signal.addEventListener('abort', () => {
      resolve('timeout');
    });
  });
  return Promise.race([promise, timedOut]);
};

// The store's close checkpoints and closes the state file, and SQLite then deletes the WAL file. A
// process that exits without the close leaves it behind (process exit alone frees daemon.lock).
const walLeft = async (dataDir: string): Promise<boolean> =>
  (await readdir(dataDir)).includes('state-poe2.db-wal');

const logText = async (dataDir: string): Promise<string> => {
  const logs = join(dataDir, 'logs');
  const files = (await readdir(logs)).filter((name) =>
    /^daemon-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name),
  );
  const texts = await Promise.all(files.map(async (name) => readFile(join(logs, name), 'utf8')));
  return texts.join('');
};

const LogLineSchema = z.looseObject({ time: z.number(), msg: z.string() });

// AC7's stop on the daemon's own clock: from its `stopping` line (the token's /shutdown arrived) to its
// `stopped` line, its last before process.exit. The test's clock would also count its own stalls under load.
const stopMs = async (dataDir: string): Promise<number> => {
  const lines = (await logText(dataDir))
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => parseJson(line, LogLineSchema, 'daemon log line'));
  const at = (msg: string): number => {
    const found = lines.find((line) => line.ok && line.value.msg === msg);
    if (found?.ok !== true) {
      throw new Error(`no ${msg} line in the daemon log`);
    }
    return found.value.time;
  };
  return at('stopped') - at('stopping');
};

// Kept at this level for the process ending: open requests, exit codes, the fatal path.
describe.concurrent('shutdown', () => {
  const folders: string[] = [];
  const daemons: Daemon[] = [];
  const freshDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-daemon-stop-'));
    folders.push(dir);
    return dir;
  };
  const track = (daemon: Daemon): Daemon => {
    daemons.push(daemon);
    return daemon;
  };
  afterAll(async () => {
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
    'no or a wrong token is 401, the token stops the process with exit 0 within 6000 ms',
    async ({ expect }) => {
      const dataDir = await freshDir();
      const daemon = track(spawnBundleDaemon(dataDir));
      const port = await ready(daemon);

      expect(await call(port, { method: 'POST', path: '/shutdown' })).toEqual({
        status: 401,
        body: UNAUTHORIZED,
      });
      const wrong = await call(port, { method: 'POST', path: '/shutdown', token: '0'.repeat(64) });
      expect(wrong).toEqual({ status: 401, body: UNAUTHORIZED });
      expect((await call(port, { method: 'GET', path: '/status' })).status).toBe(200);
      expect(daemon.child.exitCode).toBeNull();

      const token = await tokenOf(dataDir);
      expect(await call(port, { method: 'POST', path: '/shutdown', token })).toEqual({
        status: 200,
        body: { ok: true },
      });
      expect(await within(daemon.exited, EXIT_WAIT_MS)).toBe(0);
      expect(await stopMs(dataDir)).toBeLessThanOrEqual(STOP_BOUND_MS);
      expect(await walLeft(dataDir)).toBe(false);
      expect(await lockIsFree(dataDir)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  it.for(SHAPES)(
    'POST /shutdown with $name answers { ok: true } and exits 0',
    { timeout: TEST_TIMEOUT_MS },
    async (shape, { expect }) => {
      const dataDir = await freshDir();
      const daemon = track(spawnBundleDaemon(dataDir));
      const port = await ready(daemon);

      expect(await shapedShutdown(port, await tokenOf(dataDir), shape)).toEqual({
        status: 200,
        body: { ok: true },
      });
      expect(await within(daemon.exited, EXIT_WAIT_MS)).toBe(0);
    },
  );

  it(
    "PowerShell's Invoke-RestMethod -Method Post answers { ok: true } and exits 0",
    async ({ expect }) => {
      const dataDir = await freshDir();
      const daemon = track(spawnBundleDaemon(dataDir));
      const port = await ready(daemon);

      expect(await pwshShutdown(port, await tokenOf(dataDir))).toBe('{"ok":true}');
      expect(await within(daemon.exited, EXIT_WAIT_MS)).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a request in flight finishes, a second /shutdown is { ok: true } and others get the S1 503 body',
    async ({ expect }) => {
      const dataDir = await freshDir();
      const slowRoute = `{ name: 'planted', dependsOn: [], settings: MODULES[0].settings, optional: false, register: async (ctx) => { ctx.routes.post('/planted/slow', async () => { process.stdout.write('slow-started\\n'); await new Promise((resolve) => { AbortSignal.timeout(1500).addEventListener('abort', resolve); }); return { ok: true, slow: true }; }); return {}; } }`;
      const daemon = track(startPlanted(dataDir, slowRoute));
      const port = await ready(daemon);
      const token = await tokenOf(dataDir);

      const slow = call(port, { method: 'POST', path: '/planted/slow', token });
      await waitFor(daemon, /slow-started/);
      const first = await call(port, { method: 'POST', path: '/shutdown', token });
      const second = await call(port, { method: 'POST', path: '/shutdown', token });
      const status = await call(port, { method: 'GET', path: '/status' });

      expect(first).toEqual({ status: 200, body: { ok: true } });
      expect(second).toEqual({ status: 200, body: { ok: true } });
      expect(status).toEqual({ status: 503, body: STOPPING });
      expect(await slow).toEqual({ status: 200, body: { ok: true, slow: true } });
      expect(await within(daemon.exited, EXIT_WAIT_MS)).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'an unhandled rejection logs fatal, closes the store and exits 1',
    async ({ expect }) => {
      const dataDir = await freshDir();
      const rejecting = `{ name: 'planted', dependsOn: [], settings: MODULES[0].settings, optional: false, register: async (ctx) => { ctx.routes.post('/planted/reject', async () => { Promise.reject(new Error('planted rejection')); return { ok: true }; }); return {}; } }`;
      const daemon = track(startPlanted(dataDir, rejecting));
      const port = await ready(daemon);
      const token = await tokenOf(dataDir);

      expect((await call(port, { method: 'POST', path: '/planted/reject', token })).status).toBe(
        200,
      );
      expect(await within(daemon.exited, EXIT_WAIT_MS)).toBe(1);

      const fatalLines = (await logText(dataDir))
        .split('\n')
        .filter((line) => line.includes('"level":60'));
      expect(fatalLines).toHaveLength(1);
      expect(fatalLines[0]).toMatch(/planted rejection/);
      expect(fatalLines[0]).toMatch(/"stack":"Error: planted rejection\\n {4}at /);
      expect(await walLeft(dataDir)).toBe(false);
      expect(await lockIsFree(dataDir)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );
});
