// @layer module. S12a R2, AC36: the composed daemon (runMain) over a temp data folder and a fake transport registers
// shop-watch after jobs and trade, lists its worker row, provides the shopWatch peer and sends nothing on a run.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder, writes its settings and reads its token
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch } from '@exile-workbench/config/testing';
import { StatusSchema, type WorkerStatus } from '@exile-workbench/contracts';
import type { TradeTransport } from '@exile-workbench/trade';
import { afterEach, describe, expect, it } from 'vitest';
import { runMain } from './compose.ts';
import { defineModule, type DaemonModule, type Peers } from './define-module.ts';
import { MODULES } from './modules.ts';
import { jobsDefinition } from './modules/jobs/index.ts';

const SRC = fileURLToPath(new URL('./', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
// One in-process daemon start and stop over a fresh store, under gate load.
const TEST_TIMEOUT_MS = 30_000;
const RUN_READS = 50;

type Daemon = { readonly port: number; readonly token: string; readonly exited: Promise<number> };

/** What the daemon did that the test watches: each send, each http call, each shopWatch peer provided. */
type Seen = {
  readonly sends: string[];
  readonly https: string[];
  readonly peers: Peers['shopWatch'][];
};

/** The registry's modules, the jobs module with a spawn that must not run, shop-watch's start observed. */
const modulesOf = (seen: Seen): readonly DaemonModule[] =>
  MODULES.map((m) => {
    if (m.name === 'jobs') {
      return defineModule(
        jobsDefinition({
          spawn: () => {
            throw new Error('no child in this test');
          },
        }),
      );
    }
    if (m.name !== 'shop-watch') {
      return m;
    }
    return {
      ...m,
      start: async (ctx, raw) => {
        const started = await m.start(ctx, raw);
        seen.peers.push(started.provides?.shopWatch);
        return started;
      },
    };
  });

const startDaemon = async (dataDir: string, seen: Seen): Promise<Daemon> => {
  const out: string[] = [];
  const port = Promise.withResolvers<number>();
  const transport: TradeTransport = {
    identity: { id: 'own', account: null, exit: 'direct' },
    send: async () => {
      seen.sends.push('send');
      return Promise.reject(new Error('no send expected'));
    },
  };
  const exited = runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: SRC,
    hubDir: 'ew-test-no-hub',
    modules: modulesOf(seen),
    build: { version: '0.0.0', revision: 'test' },
    trade: {
      transports: [transport],
    },
    http: async () => {
      seen.https.push('http');
      return Promise.reject(new Error('no network in tests'));
    },
    gameData: { dir: SRC, bundleUrl: new URL('./no-ee2-core.mjs', import.meta.url) },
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
  const bound = await port.promise;
  return { port: bound, token: await readFile(join(dataDir, 'daemon-token'), 'ascii'), exited };
};

const call = async (
  daemon: Daemon,
  request: { readonly method: 'GET' | 'POST'; readonly path: string; readonly json?: unknown },
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const json = request.json === undefined ? {} : { 'content-type': 'application/json' };
  const response = await loopbackFetch(daemon.port, request.path, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: request.method,
    headers: { 'x-apt-token': daemon.token, ...json },
    ...(request.json === undefined ? {} : { body: JSON.stringify(request.json) }),
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

/** The shop-watch row of /status, read until its run-now tick has an outcome or the reads run out. */
const ranRow = async (daemon: Daemon): Promise<WorkerStatus | undefined> => {
  const rowOf = async (): Promise<WorkerStatus | undefined> =>
    StatusSchema.parse((await call(daemon, { method: 'GET', path: '/status' })).body).workers.find(
      (row) => row.name === 'shop-watch-poe2',
    );
  let row = await rowOf();
  for (let read = 0; read < RUN_READS && (row?.lastOutcome ?? null) === null; read += 1) {
    row = await rowOf();
  }
  return row;
};

describe('compose shop-watch', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it(
    'the composed daemon over a temp data folder and a fake transport registers shop-watch after jobs and trade, lists the shop-watch-poe2 worker row, provides the shopWatch peer, and a run sends no request outside the fake transport',
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), 'ew-compose-shop-'));
      dirs.push(dataDir);
      await writeFile(
        join(dataDir, 'settings.json'),
        JSON.stringify({ v: 1, 'shop-watch': { enabled: true } }),
      );
      const seen: Seen = { sends: [], https: [], peers: [] };
      const daemon = await startDaemon(dataDir, seen);
      try {
        const status = StatusSchema.parse(
          (await call(daemon, { method: 'GET', path: '/status' })).body,
        );
        const names = status.modules.map((row) => row.name);
        const at = names.indexOf('shop-watch');
        expect(at).toBeGreaterThan(names.indexOf('jobs'));
        expect(at).toBeGreaterThan(names.indexOf('trade'));
        expect(status.modules[at]).toEqual({ name: 'shop-watch', state: 'ready', error: null });
        expect(status.workers.find((row) => row.name === 'shop-watch-poe2')).toMatchObject({
          kind: 'in-process',
          game: 'poe2',
          enabled: true,
        });
        expect(seen.peers).toHaveLength(1);
        expect(seen.peers[0]?.account()).toBeNull();

        const run = await call(daemon, {
          method: 'POST',
          path: '/jobs/shop-watch-poe2/run',
          json: {},
        });
        expect(run).toEqual({ status: 202, body: { ok: true, run: 'started' } });
        expect((await ranRow(daemon))?.lastOutcome).toBe('unchanged');
        expect(seen).toMatchObject({ sends: [], https: [] });
      } finally {
        await call(daemon, { method: 'POST', path: '/shutdown' });
        expect(await daemon.exited).toBe(0);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
