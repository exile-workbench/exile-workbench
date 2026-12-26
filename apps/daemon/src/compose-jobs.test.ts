// @layer module. S10 R2, R14, AC2, AC14: the composed daemon (runMain) over a temp data folder, the jobs module's fake Spawn seam in place of the node adapter.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder and reads its token
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch } from '@exile-workbench/config/testing';
import {
  JobRunsAnswerSchema,
  JobsAnswerSchema,
  StatusSchema,
  type JobRunRow,
} from '@exile-workbench/contracts';
import type { Spawn } from '@exile-workbench/workers';
import { afterEach, describe, expect, it } from 'vitest';
import { runMain } from './compose.ts';
import { defineModule } from './define-module.ts';
import { MODULES } from './modules.ts';
import { jobsDefinition } from './modules/jobs/index.ts';

const SRC = fileURLToPath(new URL('./', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
// One in-process daemon start and stop over a fresh store, under gate load.
const TEST_TIMEOUT_MS = 30_000;

// A child that writes nothing and closes only when killed: every spawn recorded, the first one announced.
const fakeSpawn = () => {
  const spawned: (readonly string[])[] = [];
  const first = Promise.withResolvers<undefined>();
  const spawn: Spawn = (req) => {
    spawned.push([req.exe, ...req.args]);
    first.resolve(undefined);
    const closers: ((code: number | null) => void)[] = [];
    return {
      pid: 4242,
      onStdout: () => undefined,
      onStderr: () => undefined,
      onError: () => undefined,
      onClose: (fn) => {
        closers.push(fn);
      },
      kill: () => {
        // The close comes a promise turn after the kill, as a real child's does.
        Promise.resolve().then(
          () => {
            for (const fn of closers) {
              fn(null);
            }
          },
          () => undefined,
        );
      },
    };
  };
  return { spawn, spawned, first: first.promise };
};

type Daemon = { readonly port: number; readonly token: string; readonly exited: Promise<number> };

// The registry's modules with the jobs module built over the fake spawn; EE2's init fails (no bundle), so price is failed.
const startDaemon = async (dataDir: string, spawn: Spawn): Promise<Daemon> => {
  const out: string[] = [];
  const port = Promise.withResolvers<number>();
  const exited = runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: SRC,
    modules: MODULES.map((m) => (m.name === 'jobs' ? defineModule(jobsDefinition({ spawn })) : m)),
    build: { version: '0.0.0', revision: 'test' },
    trade: {
      transports: [],
    },
    http: async () => Promise.reject(new Error('no network in tests')),
    gameData: { dir: SRC, bundleUrl: new URL('./no-ee2-core.mjs', import.meta.url) },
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

const shutdown = async (daemon: Daemon): Promise<number> => {
  await call(daemon, { method: 'POST', path: '/shutdown' });
  return daemon.exited;
};

describe('compose jobs', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });
  const freshDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-compose-jobs-'));
    dirs.push(dir);
    return dir;
  };

  it(
    'ninja and backup registered start the daemon, /status.workers holds ninja-poe2 and ninja-poe1 then backup with kind in-process and progress null, then kind child, and GET /jobs names their owners',
    async () => {
      const dataDir = await freshDir();
      const fake = fakeSpawn();
      const daemon = await startDaemon(dataDir, fake.spawn);

      const status = StatusSchema.parse(
        (await call(daemon, { method: 'GET', path: '/status' })).body,
      );
      expect(status.workers.map((row) => [row.name, row.kind, row.progress])).toEqual([
        ['ninja-poe2', 'in-process', null],
        ['ninja-poe1', 'in-process', null],
        // S37 R7: the rates fallback is a job.
        ['rates-fallback', 'in-process', null],
        ['backup', 'child', null],
        // S26 R5: the PoE1 file opens on a fresh folder.
        ['backup-poe1', 'child', null],
        ['grading-poe2', 'child', null],
        // S30 R6: the PoE1 file opens on a fresh folder.
        ['grading-poe1', 'child', null],
        ['shop-watch-poe2', 'in-process', null],
        ['shop-watch-poe1', 'in-process', null],
        ['market-watch-poe2', 'in-process', null],
        ['market-watch-poe1', 'in-process', null],
        ['scanner-poe1', 'in-process', null],
        ['sales-watch-poe2', 'in-process', null],
        ['sales-watch-poe1', 'in-process', null],
        // S48 R37: one job over both games' client logs.
        ['characters', 'in-process', null],
        ['stash-watch-poe1', 'in-process', null],
        ['stash-prune-poe1', 'in-process', null],
      ]);
      const jobs = JobsAnswerSchema.parse(
        (await call(daemon, { method: 'GET', path: '/jobs' })).body,
      );
      expect(jobs.jobs.map((view) => [view.status.name, view.owner])).toEqual([
        ['ninja-poe2', 'ninja'],
        ['ninja-poe1', 'ninja-poe1'],
        ['rates-fallback', 'rates-fallback'],
        ['backup', 'backup'],
        ['backup-poe1', 'backup'],
        ['grading-poe2', 'grading'],
        ['grading-poe1', 'grading'],
        ['shop-watch-poe2', 'shop-watch'],
        ['shop-watch-poe1', 'shop-watch'],
        ['market-watch-poe2', 'market-watch'],
        ['market-watch-poe1', 'market-watch'],
        ['scanner-poe1', 'scanner'],
        ['sales-watch-poe2', 'sales-watch'],
        ['sales-watch-poe1', 'sales-watch'],
        ['characters', 'characters'],
        ['stash-watch-poe1', 'stash'],
        ['stash-prune-poe1', 'stash'],
      ]);
      // Presence unknown pauses the backup: nothing spawned.
      expect(fake.spawned).toEqual([]);
      expect(await shutdown(daemon)).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "a stop during a backup run with a fake spawn writes the shutdown row before the store's close step",
    async () => {
      const dataDir = await freshDir();
      const fake = fakeSpawn();
      const daemon = await startDaemon(dataDir, fake.spawn);
      const presence = await call(daemon, {
        method: 'POST',
        path: '/game/presence',
        json: { running: false, atMs: 1_800_000_000_000, game: 'poe2' },
      });
      expect(presence.status).toBe(200);
      const run = await call(daemon, { method: 'POST', path: '/jobs/backup/run', json: {} });
      expect(run).toEqual({ status: 202, body: { ok: true, run: 'started' } });
      await fake.first;
      expect(fake.spawned).toHaveLength(1);

      // The stop kills the child: the backup module's stop awaits the row, then the store closes (R14).
      expect(await shutdown(daemon)).toBe(0);

      // A write after the store's close is refused, so a row read back by the next daemon was written before it.
      const next = await startDaemon(dataDir, fakeSpawn().spawn);
      const runs = JobRunsAnswerSchema.parse(
        (await call(next, { method: 'GET', path: '/jobs/backup/runs' })).body,
      );
      expect(runs.runs).toHaveLength(1);
      expect(runs.runs[0]).toMatchObject({
        job: 'backup',
        trigger: 'run-now',
        stoppedBy: 'shutdown',
        pid: 4242,
      } satisfies Partial<JobRunRow>);
      expect(await shutdown(next)).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});
