// The composed daemon of the bank e2e tests: runMain in process over a temp data folder, a fake GGG and a fake DPAPI, with a planted module that keeps its context. Test code only.
// eslint-disable-next-line no-restricted-imports -- the tests build and remove their own temp data folders
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loopbackFetch } from '@exile-workbench/config/testing';
import type { JsonObject } from '@exile-workbench/contracts';
import type { Dpapi } from '@exile-workbench/trade';
import { z } from 'zod';
import { runMain, type RunOptions } from '../src/compose.ts';
import { defineModule, type BaseContext, type DaemonModule } from '../src/define-module.ts';
import { MODULES } from '../src/modules.ts';
import { charactersDefinition } from '../src/modules/characters/index.ts';

const srcDir = (): string => fileURLToPath(new URL('../src/', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
const CALL_TIMEOUT_MS = 15_000;
const MASK = 0x5a;
const USED = ['presence', 'status', 'jobs', 'bank', 'trade', 'settings', 'lifecycle'] as const;

export const CONTACT = 'user@example.com';

/** A reversible fake: the same key in the daemon and in an import beside it. */
export const fakeDpapi = (): Dpapi => ({
  protect: (plain) => plain.map((b) => b ^ MASK),
  unprotect: (blob) => blob.map((b) => b ^ MASK),
});

type LocalDaemonOptions = Pick<RunOptions, 'http' | 'plugins'> & {
  readonly dataDir: string;
  /** The registry's modules the daemon runs beside the planted one; absent = the bank tests' few. */
  readonly modules?: readonly DaemonModule[];
  /** The game data files; absent = no EE2 core. */
  readonly gameData?: RunOptions['gameData'];
  /** The planted module's stop, after which the bank's runs. */
  readonly onModuleStop?: () => void;
};

// A module that keeps its context: the peers, the store and the trade part a module sees.
const plantedOf = (seen: (ctx: BaseContext) => void, onStop: (() => void) | undefined) =>
  defineModule({
    name: 'planted',
    dependsOn: ['bank'],
    settings: z.strictObject({}),
    optional: false,
    register: async (ctx) => {
      seen(ctx);
      return Promise.resolve({
        stop: async () => {
          onStop?.();
          return Promise.resolve();
        },
      });
    },
  });

// The characters module finds no game installed: no test daemon reads the client log of the PC it runs on.
const withoutClientLog = (modules: readonly DaemonModule[]): readonly DaemonModule[] => {
  const absent = async () => Promise.reject(new Error('no client log in tests'));
  const files = {
    fileSize: absent,
    readRange: absent,
    registryText: async () => Promise.resolve(null),
  };
  return modules.map((m) =>
    m.name === 'characters' ? defineModule(charactersDefinition(files)) : m,
  );
};

const run = async (
  { dataDir, http, plugins, modules, gameData }: LocalDaemonOptions,
  planted: DaemonModule,
  write: (text: string) => void,
): Promise<number> =>
  runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: srcDir(),
    modules: [
      ...withoutClientLog(modules ?? MODULES.filter((m) => USED.some((name) => name === m.name))),
      planted,
    ],
    build: { version: '0.0.0', revision: 'test' },
    trade: { transports: [] },
    http,
    dpapi: fakeDpapi,
    ...(plugins === undefined ? {} : { plugins }),
    gameData: gameData ?? {
      dir: srcDir(),
      bundleUrl: new URL('../src/no-ee2-core.mjs', import.meta.url),
    },
    hubDir: 'ew-test-no-hub',
    io: { stdout: write, stderr: write },
  });

const callerOf =
  (port: number, token: string, timeoutMs: number) =>
  async (method: 'GET' | 'POST' | 'PUT', path: string, body?: JsonObject) => {
    const response = await loopbackFetch(port, path, {
      method,
      headers: {
        'x-apt-token': token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: response.status, text: await response.text() };
  };

const start = async (options: LocalDaemonOptions) => {
  const out: string[] = [];
  const port = Promise.withResolvers<number>();
  const seen = Promise.withResolvers<BaseContext>();
  const planted = plantedOf(seen.resolve, options.onModuleStop);
  const exited = run(options, planted, (text) => {
    out.push(text);
    const found = READY.exec(out.join(''))?.[1];
    if (found !== undefined) {
      port.resolve(Number(found));
    }
  });
  exited.then(
    (code) => {
      port.reject(new Error(`daemon exited ${String(code)} before ready: ${out.join('')}`));
    },
    (error: unknown) => {
      port.reject(error);
    },
  );
  const bound = await port.promise;
  const ctx = await seen.promise;
  const token = await readFile(join(options.dataDir, 'daemon-token'), 'ascii');
  const call = callerOf(bound, token, CALL_TIMEOUT_MS);
  /** A caller whose calls wait up to `timeoutMs` (a call that outlasts the 15 s default). */
  const callWithin = (timeoutMs: number): typeof call => callerOf(bound, token, timeoutMs);
  // Once over, a second stop answers the same exit code.
  const stop = async (): Promise<number> => {
    ctx.daemon.stop('shutdown');
    return exited;
  };
  /** Its planted module's context, its routes, its stop and what it wrote to stdout and stderr. */
  return { ctx, call, callWithin, stop, out };
};

export type LocalDaemon = Awaited<ReturnType<typeof start>>;

/** The temp data folders and the daemons of one test file; `clean` stops what a failed test left running. */
export const localDaemons = () => {
  const dirs: string[] = [];
  const running: LocalDaemon[] = [];
  return {
    /** A data folder with a settings.json of these sections. */
    folder: async (sections: Readonly<Record<string, JsonObject>> = {}): Promise<string> => {
      const dir = await mkdtemp(join(tmpdir(), 'ew-local-daemon-'));
      dirs.push(dir);
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ v: 1, ...sections }));
      return dir;
    },
    start: async (options: LocalDaemonOptions): Promise<LocalDaemon> => {
      const daemon = await start(options);
      running.push(daemon);
      return daemon;
    },
    clean: async (): Promise<void> => {
      await Promise.all(running.splice(0).map(async (daemon) => daemon.stop()));
      await Promise.all(
        dirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
      );
    },
  };
};
