// @layer e2e. The bundle (S7 R10, R11, R15, AC11, AC16, S9 AC44, R46): dist/daemon.mjs reports the commit it was built from, a copy outside the repo runs on the pinned node.exe, dist/read-worker.mjs answers a read, only a fresh ew-backup.exe joins dist/, and the copy runs Path of Building (S40 R1, R2, R5, R27).
// eslint-disable-next-line no-restricted-imports -- the test copies dist/ into its own temp folders and reads the token there
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { createRequire, isBuiltin } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  loadScaledMs,
  LOOPBACK_TIMEOUT_MS,
  loopbackFetch,
  spawnTracked,
  testDaemonDist,
} from '@exile-workbench/config/testing';
import { parseJson, StatusSchema, type Status } from '@exile-workbench/contracts';
import { POB_PLACE_FILE } from '@exile-workbench/pob/build';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseRecord, RECORD_NAME } from '../../../scripts/build-inputs.mjs';
import { NATIVE_EXES } from '../../../scripts/cargo-legs.mjs';
import { readDataFile } from '../src/adapters/fs.ts';
import { findProgram } from '../src/vision-program.ts';
import {
  BACKUP_EXE,
  copyBackupExe,
  formatRevision,
  runtimeCopies,
  writePobPlace,
} from '../tsdown.config.ts';
import { buildPrepares, bundleImports, git } from './build-steps.ts';
import {
  bundleProgram,
  HURRIED,
  kept,
  ready,
  spawnBundleDaemon,
  type Daemon,
} from './spawned-daemon.ts';

const DIST = testDaemonDist();
const PACKAGE_JSON = fileURLToPath(new URL('../../../package.json', import.meta.url));
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const NODE_EXE = join(REPO, 'tools', 'node', 'node.exe');
const TEST_TIMEOUT_MS = loadScaledMs(60_000);

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    (error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return false;
      }
      throw error;
    },
  );

const startBundle = async (folder: string, dataDir: string): Promise<Daemon> => {
  if (!(await exists(NODE_EXE))) {
    throw new Error(`${NODE_EXE} is missing: run node scripts/fetch-node.mjs`);
  }
  return spawnBundleDaemon(dataDir, folder);
};

const status = async (port: number): Promise<Status> => {
  const response = await loopbackFetch(port, `/status`, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
  });
  expect(response.status).toBe(200);
  return StatusSchema.parse(await response.json());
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

/** One small corpus build per game. */
const POE1_BUILD = join(REPO, 'vendor/pob1/spec/TestBuilds/3.13/OccVortex.xml');
const POE2_BUILD = join(REPO, 'tools/pob-corpus/builds/p2-made-two-sets.xml');

const PlaceSchema = z.object({ poe1: z.object({ dir: z.string(), commit: z.string() }) });

const placeOf = async (dist: string): Promise<z.infer<typeof PlaceSchema>> => {
  const text = await readFile(join(dist, POB_PLACE_FILE), 'utf8');
  const place = parseJson(text, PlaceSchema, POB_PLACE_FILE);
  if (!place.ok) {
    throw new Error(`${POB_PLACE_FILE}: ${JSON.stringify(place.error)}`);
  }
  return place.value;
};

const callerOf = async (port: number, dataDir: string) => {
  const token = await readFile(join(dataDir, 'daemon-token'), 'ascii');
  return async (method: 'GET' | 'POST', path: string, body?: object): Promise<unknown> => {
    const answer = await loopbackFetch(port, path, {
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      method,
      headers: {
        'x-apt-token': token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return answer.json();
  };
};

const LogLineSchema = z.looseObject({ msg: z.string(), readWorker: z.string().optional() });

/** The read worker URL the store logged at open (S9 R18, `store.read_worker`) in the daemon's log files. */
const loggedReadWorker = async (dataDir: string): Promise<string | undefined> => {
  const logs = join(dataDir, 'logs');
  const files = (await readdir(logs)).filter((name) => name.endsWith('.jsonl'));
  const texts = await Promise.all(files.map(async (name) => readFile(join(logs, name), 'utf8')));
  return texts
    .flatMap((text) => text.split('\n'))
    .map((line) => parseJson(line, LogLineSchema, 'daemon log line'))
    .flatMap((parsed) =>
      parsed.ok && parsed.value.msg === 'store.read_worker' ? [parsed.value] : [],
    )
    .at(0)?.readWorker;
};

// Starts the worker on the pinned node.exe from the dist copy (R33) and prints its first answer; the worker gets no --input-type.
const ASK_WORKER = `
import { Worker } from 'node:worker_threads';
const [url, path] = process.argv.slice(1);
const worker = new Worker(new URL(url), { workerData: { path }, execArgv: [] });
worker.once('error', (error) => { process.stderr.write(String(error)); process.exitCode = 3; });
worker.once('message', (answer) => { process.stdout.write(JSON.stringify(answer)); void worker.terminate(); });
worker.postMessage({ id: 1, name: 'rebuild.countsByFile', params: { table: 'listing_snapshots' } });
`;

const WorkerAnswerSchema = z.looseObject({ id: z.number(), ok: z.boolean(), value: z.unknown() });

// DIST is the bundle of the tree under test: the vitest globalSetup (packages/config/testing/build-daemon.ts) builds it once per run.
// Kept at this level for the built files running outside the repo: their chunks, addons, workers and folders.
describe.concurrent('bundle', () => {
  const folders: string[] = [];
  const daemons: Daemon[] = [];
  const tempFolder = async (prefix: string): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    folders.push(dir);
    return dir;
  };
  // The one copy outside the repo that the tests which change nothing in it share.
  const shared = { copy: '' };
  beforeAll(async () => {
    shared.copy = join(await tempFolder('ew-dist-shared-'), 'dist');
    await cp(DIST, shared.copy, { recursive: true });
  }, TEST_TIMEOUT_MS);
  afterAll(async () => {
    for (const daemon of daemons.splice(0)) {
      if (daemon.child.exitCode === null) {
        daemon.child.kill();
        await daemon.exited;
      }
    }
    await Promise.all(
      folders
        .splice(0)
        .map(async (dir) =>
          rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
        ),
    );
  });

  it('a dirty tree marks the revision with -dirty', ({ expect }) => {
    expect(formatRevision('abc123\n', '')).toBe('abc123');
    expect(formatRevision('abc123\n', ' M apps/daemon/src/main.ts\n')).toBe('abc123-dirty');
    expect(formatRevision('abc123\n', '?? notes.txt\n')).toBe('abc123-dirty');
  });

  it('the build leaves beside daemon.mjs the record of what it read: its modules, the read worker, the Hub, the copied folders and its scripts (S16 R47)', async ({
    expect,
  }) => {
    const record = parseRecord(await readFile(join(DIST, RECORD_NAME), 'utf8'));

    expect(await readFile(join(DIST, 'daemon.mjs'), 'utf8')).toContain(record?.revision ?? 'none');
    expect(record?.inputs).toEqual(
      expect.arrayContaining([
        'apps/daemon/src/main.ts',
        'packages/store/src/read-worker/worker.ts',
        'apps/daemon/hub/index.html',
        'scripts/fetch-node.mjs',
        // S6 R14: the merge module; the supplement's files stand in the copied data/poe2 folder below.
        'packages/game-data/build/supplement.ts',
        ...runtimeCopies().data.map((data) => data.from),
      ]),
    );
    expect(record?.unread).toContain('apps/overlay');
    expect(record?.unread).not.toContain('packages/ui');
  });

  it(
    '/status.revision equals the commit it was built from',
    async ({ expect }) => {
      const expected = formatRevision(
        await git(['rev-parse', 'HEAD']),
        await git(['status', '--porcelain']),
      );
      const { version } = z
        .object({ version: z.string() })
        .parse(createRequire(import.meta.url)(PACKAGE_JSON));
      const dataDir = await tempFolder('ew-bundle-rev-');
      const daemon = await startBundle(shared.copy, dataDir);
      daemons.push(daemon);
      const port = await ready(daemon);

      const body = await status(port);

      expect(body.revision).toBe(expected);
      expect(body.revision).toMatch(/^[0-9a-f]{40}(-dirty)?$/);
      expect(body.version).toBe(version);
      await shutdown(daemon, port, dataDir);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'the copied dist starts on the pinned node.exe to ready with its addons and data folders, and a second start fails daemon.store-locked',
    async ({ expect }) => {
      const first = shared.copy;
      for (const entry of [...runtimeCopies().addons, ...runtimeCopies().data]) {
        expect(await exists(join(first, entry.to)), entry.to).toBe(true);
      }
      expect(
        await exists(join(first, 'node_modules', 'better-sqlite3', 'prebuilds', 'win32-x64.node')),
      ).toBe(true);
      // S41 R3: without these two no engine of the pool takes a request.
      for (const game of ['poe1', 'poe2']) {
        expect(await exists(join(first, 'lua', 'reference', `${game}.xml`)), game).toBe(true);
      }
      const addons = new Set<string>(runtimeCopies().addons.map((addon) => addon.package));
      const { reached, texts } = await bundleImports(async (file) =>
        readFile(join(first, file), 'utf8'),
      );
      expect(reached.length).toBeGreaterThan(0);
      expect(reached.filter((name) => !isBuiltin(name) && !addons.has(name))).toEqual([]);
      // S40 R24: the MCP server is inside, its client is the tests' alone.
      expect(texts.join('')).toContain('subscriptions/listen refused');
      expect(texts.join('')).not.toContain('StreamableHTTPClientTransport');
      for (const text of texts) {
        expect(text.toLowerCase()).not.toContain(REPO.replaceAll('\\', '/').toLowerCase());
        expect(text.toLowerCase()).not.toContain(REPO.replaceAll('\\', '\\\\').toLowerCase());
      }

      const dataDir = await tempFolder('ew-bundle-data-');
      const daemon = await startBundle(first, dataDir);
      daemons.push(daemon);
      const port = await ready(daemon);
      expect((await status(port)).revision).toMatch(/^[0-9a-f]{40}/);

      const second = spawnBundleDaemon(dataDir, first, HURRIED);
      daemons.push(second);
      expect(await second.exited).toBe(1);
      expect(second.err.join('')).toMatch(/^daemon\.store-locked: /);
      await status(port);
      await shutdown(daemon, port, dataDir);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'dist/read-worker.mjs answers rebuild.countsByFile over a temp state file in a worker thread, and the read-worker URL the bundled daemon hands its store resolves to dist/read-worker.mjs',
    async ({ expect }) => {
      const dist = shared.copy;
      const dataDir = await tempFolder('ew-bundle-worker-data-');
      const daemon = await startBundle(dist, dataDir);
      daemons.push(daemon);
      const port = await ready(daemon);
      await shutdown(daemon, port, dataDir);

      const workerUrl = pathToFileURL(join(dist, 'read-worker.mjs')).href;
      expect(workerUrl).toMatch(/\/dist\/read-worker\.mjs$/u);
      expect(await loggedReadWorker(dataDir)).toBe(workerUrl);

      const asked = kept(
        spawnTracked(
          NODE_EXE,
          ['--input-type=module', '-e', ASK_WORKER, workerUrl, join(dataDir, 'state-poe2.db')],
          {
            ...bundleProgram(dist).options,
            stdio: ['ignore', 'pipe', 'pipe'],
            life: 'driver',
          },
        ),
      );
      expect(await asked.exited, asked.err.join('')).toBe(0);
      const answer = parseJson(asked.out.join(''), WorkerAnswerSchema, 'read worker answer');
      expect(answer.ok && answer.value).toMatchObject({ id: 1, ok: true, value: [] });
    },
    TEST_TIMEOUT_MS,
  );

  it('the last step before tsdown empties the folder drops the older record, so a build that fails later leaves none (S16 R33)', async ({
    expect,
  }) => {
    const out = await tempFolder('ew-build-record-');
    await writeFile(join(out, RECORD_NAME), '{}');
    await (await buildPrepares()).at(-1)?.({ options: { outDir: out } });
    expect(await exists(join(out, RECORD_NAME))).toBe(false);
  });

  it('build:done copies ew-backup.exe and ew-vision.exe into dist only when they are fresh or built, never stale ones', async ({
    expect,
  }) => {
    const release = await tempFolder('ew-bundle-exe-');
    const exe = join(release, BACKUP_EXE);
    for (const name of NATIVE_EXES) {
      await writeFile(join(release, name), `bytes of ${name}`);
    }
    for (const status1 of ['STALE', 'FAIL', 'DID-NOT-RUN'] as const) {
      const outDir = await tempFolder('ew-bundle-out-');
      expect(copyBackupExe({ status: status1, exe, detail: [] }, outDir), status1).toBe(false);
      for (const name of NATIVE_EXES) {
        expect(await exists(join(outDir, name)), status1).toBe(false);
      }
    }
    const none = await tempFolder('ew-bundle-out-');
    expect(copyBackupExe(null, none)).toBe(false);
    for (const status1 of ['FRESH', 'BUILT'] as const) {
      const outDir = await tempFolder('ew-bundle-out-');
      expect(copyBackupExe({ status: status1, exe, detail: [] }, outDir), status1).toBe(true);
      for (const name of NATIVE_EXES) {
        expect(await readFile(join(outDir, name), 'utf8')).toBe(`bytes of ${name}`);
      }
      // S39 R20: the copied vision program is the one its hash file vouches for.
      expect(findProgram(outDir, readDataFile)).toEqual({
        ok: true,
        value: join(outDir, 'ew-vision.exe'),
      });
    }
  });

  it(
    'the copied pob-engine.mjs alone measures a build on the Path of Building of pob-place.json',
    async ({ expect }) => {
      const dist = shared.copy;
      const { node, options } = bundleProgram(dist);
      const { poe1 } = await placeOf(dist);
      const engine = spawnTracked(node, [join(dist, 'pob-engine.mjs'), poe1.dir], {
        ...options,
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        life: 'driver',
      });
      daemons.push(kept(engine));
      const said = async (): Promise<unknown> => {
        const received: unknown[] = await once(engine, 'message', {
          signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
        });
        return received[0];
      };

      expect(await said()).toEqual({ ready: true });
      const xml = await readFile(POE1_BUILD, 'utf8');
      engine.send({ id: 1, request: { op: 'measure', xml, changes: [] } });
      expect(await said()).toMatchObject({
        id: 1,
        answer: {
          ok: true,
          value: { facts: { identity: { className: 'Witch', ascendancy: 'Occultist' } } },
        },
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'the copied daemon starts no engine, refuses the game whose checkout moved after the build, loads a build of the other one and stops cleanly while its engine is alive',
    async ({ expect }) => {
      const dataDir = await tempFolder('ew-pob-data-');
      const dist = await tempFolder('ew-dist-copy-');
      await cp(DIST, dist, { recursive: true });
      // The checkout itself is never touched: the build's word on it is.
      const moved = 'f'.repeat(40);
      const placeFile = join(dist, POB_PLACE_FILE);
      const { poe1 } = await placeOf(dist);
      const text = await readFile(placeFile, 'utf8');
      await writeFile(placeFile, text.replace(poe1.commit, moved));
      const daemon = spawnBundleDaemon(dataDir, dist);
      daemons.push(daemon);
      const ask = await callerOf(await ready(daemon), dataDir);
      const { modules } = await status(await ready(daemon));

      expect(modules).toContainEqual({ name: 'pob', state: 'ready', error: null });
      expect(await ask('GET', '/pob/status')).toMatchObject({
        engines: { poe1: 0, poe2: 0 },
        builds: null,
        commits: { poe1: moved },
      });
      const load = async (file: string): Promise<unknown> =>
        ask('POST', '/pob/run', { command: 'load', args: { file } });
      const refusal = await load(POE1_BUILD);
      expect(refusal).toMatchObject({ ok: false, code: 'off' });
      expect(JSON.stringify(refusal)).toContain(
        `commit ffffffffff: it is at ${poe1.commit.slice(0, 10)} now. Build Exile Workbench again`,
      );
      expect(await load(POE2_BUILD)).toMatchObject({ ok: true });
      expect(await ask('GET', '/pob/status')).toMatchObject({
        engines: { poe1: 0, poe2: 1 },
        builds: 1,
      });

      await ask('POST', '/shutdown');
      expect(await daemon.exited).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it('the build names no Path of Building in a ship build or when a checkout is missing (D-S40-6)', async ({
    expect,
  }) => {
    const out = await tempFolder('ew-pob-place-');
    const vendor = await tempFolder('ew-pob-vendor-');
    await mkdir(join(vendor, 'pob1', 'runtime'), { recursive: true });
    await writeFile(join(vendor, 'pob1', 'runtime', 'lua51.dll'), 'MZ');

    expect(await writePobPlace(out, { ship: true })).toBe(false);
    expect(await writePobPlace(out, { ship: false, vendor })).toBe(false);
    expect(await exists(join(out, POB_PLACE_FILE))).toBe(false);
    expect(await writePobPlace(out, { ship: false })).toBe(true);
    expect((await placeOf(out)).poe1.commit).toMatch(/^[0-9a-f]{40}$/u);
  });
});
