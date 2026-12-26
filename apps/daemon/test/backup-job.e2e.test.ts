// @layer e2e. The backup job end to end (S10 R24, R22, R6, AC24): the bundled daemon over temp folders, presence closed, POST /jobs/backup/run runs dist/ew-backup.exe and its row reads run-now, changed, exit 0, progress m/m.
// eslint-disable-next-line no-restricted-imports -- the test copies dist/ and the exe into its own temp folders, writes their settings.json and reads the token and the backup it made
import { copyFile, cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
// eslint-disable-next-line no-restricted-imports -- AC24 polls the daemon's runs every 250 ms of real time around a real child
import { setTimeout as sleep } from 'node:timers/promises';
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
import { JobRunsAnswerSchema, parseJson, type JobRunRow } from '@exile-workbench/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureBackupExe } from '../../../scripts/cargo-legs.mjs';
import { BACKUP_EXE } from '../tsdown.config.ts';

type ChildProcess = ReturnType<typeof spawnTracked>;

const DIST = testDaemonDist();
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const NODE_EXE = join(REPO, 'tools', 'node', 'node.exe');
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/u;
// One release build at most per run (S9 Task 24's tests share the stamp).
const BUILD_TIMEOUT_MS = 1_800_000;
const RUN_TIMEOUT_MS = loadScaledMs(90_000);
const POLL_MS = 250;
const POLL_LIMIT_MS = 60_000;
const SNAPSHOT_NAME = /^state-poe2-\d{4}-\d{2}-\d{2}\.db$/u;
// Any wall time: the record drops only a lower atMs that follows a report.
const PRESENCE_AT_MS = 1_800_000_000_000;

type Daemon = {
  readonly child: ChildProcess;
  readonly out: string[];
  readonly err: string[];
  readonly exited: Promise<number | null>;
};

const collect = (child: ChildProcess): Daemon => {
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

const startBundle = (folder: string, dataDir: string): Daemon =>
  collect(
    spawnTracked(NODE_EXE, [join(folder, 'daemon.mjs'), '--data-dir', dataDir, '--port', '0'], {
      cwd: folder,
      // A dist that resolves a package through the pnpm shim's NODE_PATH is not self-contained.
      // eslint-disable-next-line no-restricted-properties -- the child gets the test's own environment minus NODE_PATH, no setting is read
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_PATH')),
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );

const ready = async (daemon: Daemon): Promise<number> =>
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

type Api = {
  readonly post: (path: string, body: unknown) => Promise<{ status: number; text: string }>;
  readonly get: (path: string) => Promise<{ status: number; text: string }>;
};

const apiOf = (port: number, token: string): Api => {
  const answer = async (response: Response) => ({
    status: response.status,
    text: await response.text(),
  });
  return {
    post: async (path, body) => {
      const response = await loopbackFetch(port, path, {
        signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
        method: 'POST',
        headers: { 'x-apt-token': token, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return answer(response);
    },
    get: async (path) => {
      const response = await loopbackFetch(port, path, {
        signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
        headers: { 'x-apt-token': token },
      });
      return answer(response);
    },
  };
};

/** GET /jobs/backup/runs every 250 ms until one row exists, failing after 60 s with the last answer. */
const firstRun = async (api: Api): Promise<JobRunRow> => {
  let last = '';
  for (let waited = 0; waited <= POLL_LIMIT_MS; waited += POLL_MS) {
    const { status, text } = await api.get('/jobs/backup/runs');
    last = `${String(status)} ${text}`;
    const parsed = parseJson(text, JobRunsAnswerSchema, 'JobRunsAnswer');
    const row = parsed.ok ? parsed.value.runs[0] : undefined;
    if (row !== undefined) {
      return row;
    }
    await sleep(POLL_MS);
  }
  throw new Error(`no backup run row after ${String(POLL_LIMIT_MS)} ms, last answer: ${last}`);
};

describe('backup job', () => {
  const folders: string[] = [];
  const state: { exe: string; daemon: Daemon | null; api: Api | null } = {
    exe: '',
    daemon: null,
    api: null,
  };
  const tempFolder = async (prefix: string): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    folders.push(dir);
    return dir;
  };

  beforeAll(async () => {
    const exe = await ensureBackupExe({ build: true });
    if (exe.status !== 'FRESH' && exe.status !== 'BUILT') {
      const prefix = exe.status === 'DID-NOT-RUN' ? 'DID-NOT-RUN: ' : '';
      throw new Error(`${prefix}ensureBackupExe ${exe.status}: ${exe.detail.join(' | ')}`);
    }
    state.exe = exe.exe;
  }, BUILD_TIMEOUT_MS);

  afterAll(async () => {
    const { daemon, api } = state;
    if (daemon !== null && daemon.child.exitCode === null) {
      if (api !== null) {
        await api.post('/shutdown', {});
      } else {
        // Never ready: no token to shut it down with, so its own handle kills it.
        daemon.child.kill();
      }
      await daemon.exited;
    }
    await Promise.all(
      folders.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  }, RUN_TIMEOUT_MS);

  it(
    'the bundled daemon over a temp data folder and backup folder, presence posted running false, POST /jobs/backup/run runs dist/ew-backup.exe and its row reads run-now, changed, exit 0, progress m/m, and state-poe2-<day>.db exists under the backup folder',
    async () => {
      const dist = join(await tempFolder('ew-job-dist-'), 'dist');
      await cp(DIST, dist, { recursive: true });
      await copyFile(state.exe, join(dist, BACKUP_EXE));
      const dataDir = await tempFolder('ew-job-data-');
      const backupDir = join(await tempFolder('ew-job-backup-'), 'backups');
      await writeFile(
        join(dataDir, 'settings.json'),
        JSON.stringify({ v: 1, backup: { dir: backupDir } }),
      );

      const daemon = startBundle(dist, dataDir);
      state.daemon = daemon;
      const port = await ready(daemon);
      const api = apiOf(port, await readFile(join(dataDir, 'daemon-token'), 'ascii'));
      state.api = api;

      const presence = await api.post('/game/presence', {
        running: false,
        atMs: PRESENCE_AT_MS,
        game: 'poe2',
      });
      expect(presence.status, presence.text).toBe(200);
      const run = await api.post('/jobs/backup/run', {});
      expect(run.status, run.text).toBe(202);

      const row = await firstRun(api);
      expect(row, daemon.err.join('')).toMatchObject({
        job: 'backup',
        trigger: 'run-now',
        outcome: 'changed',
        exitCode: 0,
      });
      expect(row.progress?.m).toBeGreaterThan(0);
      expect(row.progress?.n).toBe(row.progress?.m);
      const copies = await readdir(join(backupDir, 'poe2', 'state'));
      expect(copies.filter((name) => SNAPSHOT_NAME.test(name))).toHaveLength(1);

      const shutdown = await api.post('/shutdown', {});
      expect(shutdown.status, shutdown.text).toBe(200);
      expect(await daemon.exited).toBe(0);
    },
    RUN_TIMEOUT_MS,
  );
});
