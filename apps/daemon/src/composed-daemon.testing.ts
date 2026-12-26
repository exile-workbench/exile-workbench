// Test kit of the composed-daemon module tests (S15a, S15b, S15d): runMain in process over the real MODULES and a temp
// data folder, a token-carrying caller, and the screen ids screens.ts lists. Outside modules/, so every test may import it. Test code only.
// eslint-disable-next-line no-restricted-imports -- the kit builds and removes its temp data folders, writes their settings.json, reads the token and the screens.ts text
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch } from '@exile-workbench/config/testing';
import { runMain } from './compose.ts';
import { MODULES } from './modules.ts';

const srcDir = (): string => fileURLToPath(new URL('./', import.meta.url));
const screensTs = (): string => fileURLToPath(new URL('../hub/src/screens.ts', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
// HS2's line form, as the hub e2e reads it.
const SCREEN_LINE = /^'([a-z][a-z0-9-]*)': \(\) => import\(/u;

export type ComposedDaemon = {
  readonly port: number;
  readonly token: string;
  readonly exited: Promise<number>;
  /** Whether the process already ended (a test's own POST /restart or /shutdown). */
  readonly ended: () => boolean;
};

const startDaemon = async (dataDir: string): Promise<ComposedDaemon> => {
  const out: string[] = [];
  const port = Promise.withResolvers<number>();
  const exited = runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: srcDir(),
    modules: MODULES,
    build: { version: '0.0.0', revision: 'test' },
    trade: {
      transports: [],
    },
    http: async () => Promise.reject(new Error('no network in tests')),
    gameData: { dir: srcDir(), bundleUrl: new URL('./no-ee2-core.mjs', import.meta.url) },
    hubDir: 'ew-test-no-hub',
    io: {
      stdout: (text) => {
        out.push(text);
        const found = READY.exec(out.join(''))?.[1];
        if (found !== undefined) {
          port.resolve(Number(found));
        }
      },
      stderr: () => undefined,
    },
  });
  exited.then(
    (code) => {
      port.reject(new Error(`daemon exited ${String(code)} before ready`));
    },
    (error: unknown) => {
      port.reject(error);
    },
  );
  const state = { ended: false };
  exited.then(
    () => {
      state.ended = true;
    },
    () => {
      state.ended = true;
    },
  );
  const bound = await port.promise;
  const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');
  return { port: bound, token, exited, ended: () => state.ended };
};

/** One call to the daemon; `token: false` sends it without the X-APT-Token header. */
export const callComposed = async (
  daemon: ComposedDaemon,
  request: {
    readonly method: 'GET' | 'POST';
    readonly path: string;
    readonly token?: boolean;
  },
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const response = await loopbackFetch(daemon.port, request.path, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: request.method,
    headers: request.token === false ? {} : { 'x-apt-token': daemon.token },
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

/** The screen ids of screens.ts, in file order, that are among `ids`. */
export const screensTsIds = async (ids: readonly string[]): Promise<string[]> =>
  (await readFile(screensTs(), 'utf8'))
    .split('\n')
    .map((line) => SCREEN_LINE.exec(line.trimStart())?.[1])
    .filter((id) => id !== undefined)
    .filter((id) => ids.includes(id));

/** The temp data folders and the daemons of one test file; `clean` (in afterEach) shuts down and removes what it started. */
export const composedDaemons = () => {
  const dirs: string[] = [];
  const daemons: ComposedDaemon[] = [];
  return {
    /** A fresh data folder, holding `settings` as its settings.json when given. */
    folder: async (prefix: string, settings?: object): Promise<string> => {
      const dir = await mkdtemp(join(tmpdir(), prefix));
      dirs.push(dir);
      if (settings !== undefined) {
        await writeFile(join(dir, 'settings.json'), JSON.stringify(settings));
      }
      return dir;
    },
    start: async (dataDir: string): Promise<ComposedDaemon> => {
      const daemon = await startDaemon(dataDir);
      daemons.push(daemon);
      return daemon;
    },
    clean: async (): Promise<void> => {
      for (const daemon of daemons.splice(0)) {
        if (!daemon.ended()) {
          await callComposed(daemon, { method: 'POST', path: '/shutdown' });
        }
        await daemon.exited;
      }
      for (const dir of dirs.splice(0)) {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
};
