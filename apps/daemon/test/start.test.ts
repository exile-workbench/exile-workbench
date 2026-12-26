// @layer e2e. The daemon start as a real process (S7 R2, R3, R7, AC1, AC4, AC9): files made, the strict /status, the port order, module failures, settings refusals.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folders
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { StatusSchema, type Status } from '@exile-workbench/contracts';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch, spawnTracked } from '@exile-workbench/config/testing';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kept, ready, type Daemon } from './spawned-daemon.ts';

/** A job row before its first tick. */
const NOT_RUN = { lastOutcome: null, lastTick: null } as const;

const DAEMON_DIR = fileURLToPath(new URL('../', import.meta.url));
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const MAIN = join(SRC, 'main.ts');
// The slowest test (a held port, two daemon starts) takes 4.9 s alone and 21.4 s held to 0.3 of a core (11.12.2026),
// within 2x of the old 40 s: about 3x that, stretched by the gate's load factor.
const TEST_TIMEOUT_MS = loadScaledMs(65_000);
// One cold daemon start (a node child that strips TS, opens the store, inits EE2) and its stop under gate load.
const START_STOP_MS = 25_000;

const launch = (nodeArgs: readonly string[]): Daemon =>
  kept(
    spawnTracked(process.execPath, nodeArgs, {
      cwd: DAEMON_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Tests run side by side: the child check after one of them would end the daemons of the others.
      life: 'driver',
    }),
  );

const startMain = (dataDir: string, ...extra: readonly string[]): Daemon =>
  launch([MAIN, '--data-dir', dataDir, ...(extra.length > 0 ? extra : ['--port', '0'])]);

// The registry's modules plus one more, defined by `source` (a defineModule argument), or none; EE2's init fails (no-ee2-core.mjs).
const startPlanted = (dataDir: string, source: string | null): Daemon => {
  const url = (name: string): string => JSON.stringify(pathToFileURL(join(SRC, name)).href);
  const extra = source === null ? '[]' : `[defineModule(${source})]`;
  const script = [
    `import { runMain } from ${url('compose.ts')};`,
    `import { defineModule } from ${url('define-module.ts')};`,
    `import { MODULES } from ${url('modules.ts')};`,
    `const planted = ${extra};`,
    `const code = await runMain({ argv: ${JSON.stringify(['--data-dir', dataDir, '--port', '0'])}, localAppData: undefined, mainDir: ${JSON.stringify(SRC)}, modules: [...MODULES, ...planted], build: { version: '0.0.0', revision: 'test' }, trade: { transports: [] }, http: async () => Promise.reject(new Error('no network in tests')), gameData: { dir: ${JSON.stringify(SRC)}, bundleUrl: new URL(${url('no-ee2-core.mjs')}) }, io: { stdout: (t) => { process.stdout.write(t); }, stderr: (t) => { process.stderr.write(t); } } });`,
    'process.exit(code);',
  ].join('\n');
  return launch(['--input-type=module', '-e', script]);
};

const call = async (
  port: number,
  request: Readonly<{ method: 'GET' | 'POST'; path: string; token?: string; json?: unknown }>,
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const token: Record<string, string> =
    request.token === undefined ? {} : { 'x-apt-token': request.token };
  const json = request.json === undefined ? {} : { 'content-type': 'application/json' };
  const response = await loopbackFetch(port, request.path, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: request.method,
    headers: { ...token, ...json },
    ...(request.json === undefined ? {} : { body: JSON.stringify(request.json) }),
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

const tokenOf = async (dataDir: string): Promise<string> =>
  readFile(join(dataDir, 'daemon-token'), 'ascii');

const shutdown = async (daemon: Daemon, port: number, dataDir: string): Promise<number | null> => {
  await call(port, { method: 'POST', path: '/shutdown', token: await tokenOf(dataDir) });
  return daemon.exited;
};

const stderrLines = (daemon: Daemon): readonly string[] =>
  daemon.err.join('').trimEnd().split(/\r?\n/);

// A held daemon.lock would keep the next start waiting 10 s, then store-locked: ready proves it is free.
const lockIsFree = async (dataDir: string): Promise<boolean> => {
  const next = startMain(dataDir);
  const port = await ready(next);
  expect(await shutdown(next, port, dataDir)).toBe(0);
  return true;
};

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

// The store's close checkpoints and closes the state file, and SQLite then deletes its WAL and shm
// files. A process that exits without the close leaves them (process exit alone frees daemon.lock).
const walLeft = async (dataDir: string): Promise<readonly string[]> =>
  (await readdir(dataDir)).filter((name) => /^state-poe2\.db-(wal|shm)$/.test(name));

const statusOf = async (port: number): Promise<Status> =>
  StatusSchema.parse((await call(port, { method: 'GET', path: '/status' })).body);

// Kept at this level for the process: its exit codes, its files, its port.
describe.concurrent('start', () => {
  const folders: string[] = [];
  const daemons: Daemon[] = [];
  const freshDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-daemon-start-'));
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

  type Fresh = {
    readonly port: number;
    readonly status: Awaited<ReturnType<typeof call>>;
    readonly files: Readonly<Record<'lock' | 'state' | 'settings' | 'backups', boolean>> & {
      readonly dataDir: string;
    };
  };
  const world: { fresh?: Fresh } = {};
  const fresh = (): Fresh => {
    if (world.fresh === undefined) {
      throw new Error('the fresh start did not run');
    }
    return world.fresh;
  };
  // One start of a fresh folder, read by the three tests below and stopped clean.
  beforeAll(async () => {
    const dataDir = await freshDir();
    const daemon = track(startMain(dataDir));
    const port = await ready(daemon);
    const status = await call(port, { method: 'GET', path: '/status' });
    const has = async (name: string): Promise<boolean> => exists(join(dataDir, name));
    world.fresh = {
      port,
      status,
      files: {
        dataDir,
        lock: await has('daemon.lock'),
        state: await has('state-poe2.db'),
        settings: await has('settings.json'),
        backups: await has('backups'),
      },
    };
    expect(await shutdown(daemon, port, dataDir)).toBe(0);
  }, TEST_TIMEOUT_MS);

  it(
    'a fresh dataDir gets the token, the lock and the state file and /status passes the strict schema',
    async ({ expect }) => {
      const { port, status, files } = fresh();
      expect(await tokenOf(files.dataDir)).toMatch(/^[0-9a-f]{64}$/);
      expect(files).toMatchObject({ lock: true, state: true, settings: false });
      expect(status.status).toBe(200);
      const parsed = StatusSchema.parse(status.body);
      expect(parsed).toMatchObject({
        ready: true,
        protocol: 1,
        session: false,
        // S8 Q9: the ninja job's row; no league yet, so no tick has run. S10 R2: then the backup job's,
        // paused while presence is unknown.
        workers: [
          { name: 'ninja-poe2', game: 'poe2', enabled: true, lastOutcome: null, lastTick: null },
          // S23 R25: the PoE1 dense job, no PoE1 league on a fresh folder, so its tick sends nothing.
          { name: 'ninja-poe1', game: 'poe1', enabled: true, lastOutcome: null, lastTick: null },
          // S37 R7: the rates-fallback job, no PoE2 league on a fresh folder, so it reads disabled.
          { name: 'rates-fallback', game: 'poe2', enabled: false, ...NOT_RUN },
          { name: 'backup', game: 'poe2', enabled: true, lastOutcome: null, lastTick: null },
          // S26 R5: the PoE1 file opens on a fresh folder.
          { name: 'backup-poe1', game: 'poe1', enabled: true, lastOutcome: null, lastTick: null },
          // S18 R1: no league on a fresh folder, so the grading job reads disabled.
          { name: 'grading-poe2', game: 'poe2', enabled: false, lastTick: null },
          { name: 'grading-poe1', game: 'poe1', enabled: false, lastTick: null },
          // S12a R2: the shop-watch job, no account listed, so its first tick will skip.
          { name: 'shop-watch-poe2', game: 'poe2', enabled: false, ...NOT_RUN },
          // S28 R8: every PoE1 worker ships off.
          { name: 'shop-watch-poe1', game: 'poe1', enabled: false, ...NOT_RUN },
          // S12b R16: no league and no account on a fresh folder, so the market-watch job reads disabled.
          { name: 'market-watch-poe2', game: 'poe2', enabled: false, ...NOT_RUN },
          { name: 'market-watch-poe1', game: 'poe1', enabled: false, ...NOT_RUN },
          // S29 R1, R6: the scanner and stash-watch ship off.
          { name: 'scanner-poe1', game: 'poe1', enabled: false, ...NOT_RUN },
          // S12c R20: the sales-watch job, off until the user's live check.
          { name: 'sales-watch-poe2', game: 'poe2', enabled: false, ...NOT_RUN },
          { name: 'sales-watch-poe1', game: 'poe1', enabled: false, ...NOT_RUN },
          // S48 R37: on by itself, so its first look may have come.
          { name: 'characters', game: null, enabled: true },
          { name: 'stash-watch-poe1', game: 'poe1', enabled: false, ...NOT_RUN },
          // S29 R16: the retention holds whether the watch is on or off.
          { name: 'stash-prune-poe1', game: 'poe1', enabled: true, ...NOT_RUN },
        ],
        config: { port, poe2League: '', accountName: '' },
        game: { running: null, reportedAtMs: null },
      });
      // No other program is asked at start or later: the member keeps its one fixed value (TS-MOD-27).
      expect(parsed.budget?.guard).toEqual({ verdict: 'not-running', atMs: null });
      expect(parsed.modules).toEqual([
        { name: 'presence', state: 'ready', error: null },
        { name: 'status', state: 'ready', error: null },
        { name: 'jobs', state: 'ready', error: null },
        { name: 'bank', state: 'ready', error: null },
        // S3 R3: a fresh dataDir has no contact in settings.json, so the trade module is off and says why.
        { name: 'trade', state: 'off', error: 'Add your e-mail in Configure' },
        // S8 Task 18: the real ninja module starts (optional, enabled by default).
        { name: 'ninja', state: 'ready', error: null },
        // S23 R25: after ninja, before price; the PoE1 file opens on a fresh folder.
        { name: 'ninja-poe1', state: 'ready', error: null },
        // S37 R1: the rates-fallback module, after both ninja modules.
        { name: 'rates-fallback', state: 'ready', error: null },
        // S10 R23: the default <dataDir>\backups passes the guard.
        { name: 'backup', state: 'ready', error: null },
        // S18 R1: the grading module defines its child job (no league set: the job reads disabled).
        { name: 'grading', state: 'ready', error: null },
        // S6 Task 30: the stubs of Tasks 24 and 25 register in their final order.
        { name: 'trade-proxy', state: 'ready', error: null },
        // S13: the liquidity module registers before price, whose dependsOn names it.
        { name: 'liquidity', state: 'ready', error: null },
        { name: 'price', state: 'ready', error: null },
        // S39 R20: the screen reader ships switched off.
        { name: 'vision', state: 'off', error: 'switched off in Configure' },
        { name: 'shop-watch', state: 'ready', error: null },
        { name: 'market-watch', state: 'ready', error: null },
        // S29 R1: the PoE1 file opens on a fresh folder.
        { name: 'scanner', state: 'ready', error: null },
        { name: 'sales-watch', state: 'ready', error: null },
        // S35 R11, S34 R1: builds, then agent after every door's peer module, before settings (D-S15d-X1).
        { name: 'builds', state: 'ready', error: null },
        { name: 'agent', state: 'ready', error: null },
        // S40 R2: a source run has no pob-place.json, which only a build writes.
        {
          name: 'pob',
          state: 'off',
          error: 'this copy has no Path of Building: pob-place.json is missing',
        },
        // S48 R35: optional, right after pob.
        { name: 'characters', state: 'ready', error: null },
        // S16 R1: the settings module registers before lifecycle.
        { name: 'settings', state: 'ready', error: null },
        { name: 'lifecycle', state: 'ready', error: null },
        // S15d R5: the stash module registers after lifecycle and before hub (D-S15d-X1).
        { name: 'stash', state: 'ready', error: null },
        // S14 R1: the hub module registers last, ready over the source run's apps/daemon/hub/dist.
        { name: 'hub', state: 'ready', error: null },
      ]);
      // S5's health of the opened store, read from memory by the status part (X32).
      expect(parsed.store).toMatchObject({ writable: true, reachable: true });
      expect(parsed.store?.path).toMatch(/state-poe2\.db$/);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a fresh data folder starts with jobs ready right after status in /status.modules',
    ({ expect }) => {
      const status = StatusSchema.parse(fresh().status.body);
      const names = status.modules.map((row) => row.name);
      // S10 R3: the required jobs module registers right after status, before every module with a job.
      expect(names.slice(0, 3)).toEqual(['presence', 'status', 'jobs']);
      expect(status.modules[2]).toEqual({ name: 'jobs', state: 'ready', error: null });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a fresh data folder lists the workers ninja-poe2 kind in-process and backup kind child, and the modules jobs, ninja then backup ready',
    ({ expect }) => {
      const status = StatusSchema.parse(fresh().status.body);
      // S10 R2: one workers peer, the jobs module's, in definition order. Presence unknown pauses the backup run.
      expect(status.workers.map((row) => [row.name, row.kind, row.progress])).toEqual([
        ['ninja-poe2', 'in-process', null],
        ['ninja-poe1', 'in-process', null],
        ['rates-fallback', 'in-process', null],
        ['backup', 'child', null],
        // S26 R5: the PoE1 file opens on a fresh folder.
        ['backup-poe1', 'child', null],
        ['grading-poe2', 'child', null],
        ['grading-poe1', 'child', null],
        ['shop-watch-poe2', 'in-process', null],
        ['shop-watch-poe1', 'in-process', null],
        ['market-watch-poe2', 'in-process', null],
        ['market-watch-poe1', 'in-process', null],
        ['scanner-poe1', 'in-process', null],
        ['sales-watch-poe2', 'in-process', null],
        ['sales-watch-poe1', 'in-process', null],
        ['characters', 'in-process', null],
        ['stash-watch-poe1', 'in-process', null],
        ['stash-prune-poe1', 'in-process', null],
      ]);
      expect(status.workers[2]).toMatchObject({ lastTick: null, lastOutcome: null });
      const ready3 = status.modules.filter((row) => ['jobs', 'ninja', 'backup'].includes(row.name));
      expect(ready3).toEqual([
        { name: 'jobs', state: 'ready', error: null },
        { name: 'ninja', state: 'ready', error: null },
        { name: 'backup', state: 'ready', error: null },
      ]);
      // A fresh install makes no backup folder: the program creates it on its first run (README).
      expect(fresh().files.backups).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a failed EE2 init marks price failed, POST /price answers 503 no-game-data and the /trade2 routes still answer',
    async ({ expect }) => {
      const dataDir = await freshDir();
      await writeFile(
        join(dataDir, 'settings.json'),
        JSON.stringify({ trade: { poe2League: 'Dawn' } }),
      );
      const daemon = track(startPlanted(dataDir, null));
      const port = await ready(daemon);
      const token = await tokenOf(dataDir);

      const status = await statusOf(port);
      expect(status.modules.find((row) => row.name === 'price')?.state).toBe('failed');
      expect(status.modules.find((row) => row.name === 'trade-proxy')).toEqual({
        name: 'trade-proxy',
        state: 'ready',
        error: null,
      });

      const price = await call(port, {
        method: 'POST',
        path: '/price',
        token,
        json: { game: 'poe2', itemText: 'Item Class: Belts', unit: 'exalted' },
      });
      expect(price).toMatchObject({ status: 503, body: { ok: false, reason: 'no-game-data' } });

      // The trade module is off (no contact): the proxy's own refusal, not a 404 or the stopping body.
      const leagues = await call(port, { method: 'GET', path: '/trade2/data/leagues', token });
      expect(leagues).toEqual({
        status: 503,
        body: { error: { code: 1, message: 'trade module off' } },
      });
      expect(await call(port, { method: 'GET', path: '/trade/data/leagues', token })).toEqual({
        status: 503,
        body: { error: { code: 1, message: 'trade module off' } },
      });
      expect(await shutdown(daemon, port, dataDir)).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a held port is daemon.port-in-use and frees the lock',
    async ({ expect }) => {
      const holderDir = await freshDir();
      const holder = track(startMain(holderDir));
      const heldPort = await ready(holder);
      const dataDir = await freshDir();
      await writeFile(
        join(dataDir, 'settings.json'),
        JSON.stringify({ daemon: { port: heldPort } }),
      );

      // No --port: settings.daemon.port names the held port (R3: flag, else settings, else 17860).
      const second = track(launch([MAIN, '--data-dir', dataDir]));

      expect(await second.exited).toBe(1);
      expect(stderrLines(second)).toEqual([`daemon.port-in-use: 127.0.0.1:${String(heldPort)}`]);
      expect(await walLeft(dataDir)).toEqual([]);
      expect(await shutdown(holder, heldPort, holderDir)).toBe(0);
      // The port is free now: the same settings bind it, which also proves the lock was released.
      const third = track(launch([MAIN, '--data-dir', dataDir]));
      expect(await ready(third)).toBe(heldPort);
      expect(await shutdown(third, heldPort, dataDir)).toBe(0);
    },
    // Three daemon starts one after another, no wait the test could inject.
    3 * START_STOP_MS,
  );

  it(
    'an optional module that throws is failed and ready stays true, a required one fails the start',
    async ({ expect }) => {
      const optionalDir = await freshDir();
      const throwing = (optional: string): string =>
        `{ name: 'planted', dependsOn: [], settings: MODULES[0].settings, optional: ${optional}, register: async () => { throw new Error('planted register failure'); } }`;
      const optional = track(startPlanted(optionalDir, throwing('true')));
      const port = await ready(optional);

      const status = await statusOf(port);
      expect(status.ready).toBe(true);
      expect(status.modules.at(-1)).toEqual({
        name: 'planted',
        state: 'failed',
        error: 'planted register failure',
      });
      expect(await shutdown(optional, port, optionalDir)).toBe(0);

      const requiredDir = await freshDir();
      const required = track(startPlanted(requiredDir, throwing('false')));
      expect(await required.exited).toBe(1);
      expect(stderrLines(required)).toEqual([
        'daemon.module-start: planted: planted register failure',
      ]);
      expect(await walLeft(requiredDir)).toEqual([]);
      expect(await lockIsFree(requiredDir)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'invalid settings JSON and an out-of-range settings port are daemon.settings, the file untouched',
    async ({ expect }) => {
      const dataDir = await freshDir();
      const settingsPath = join(dataDir, 'settings.json');
      await writeFile(settingsPath, '{ "daemon": ');
      const broken = track(startMain(dataDir));
      expect(await broken.exited).toBe(1);
      expect(stderrLines(broken)).toHaveLength(1);
      expect(stderrLines(broken)[0]).toMatch(/^daemon\.settings: /);
      expect(await readFile(settingsPath, 'utf8')).toBe('{ "daemon": ');

      await writeFile(settingsPath, JSON.stringify({ daemon: { port: 80 } }));
      const lowPort = track(startMain(dataDir));
      expect(await lowPort.exited).toBe(1);
      expect(stderrLines(lowPort)[0]).toMatch(/^daemon\.settings: .*daemon\.port/);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a newer unknown key in daemon and in a module section starts, is logged once by name and stays in the file',
    async ({ expect }) => {
      const dataDir = await freshDir();
      const settingsPath = join(dataDir, 'settings.json');
      const text = JSON.stringify({ v: 1, daemon: { future: 1 }, presence: { newer: true } });
      await writeFile(settingsPath, text);

      const daemon = track(startMain(dataDir));
      const port = await ready(daemon);
      expect(await shutdown(daemon, port, dataDir)).toBe(0);

      const logs = join(dataDir, 'logs');
      const lines = (
        await Promise.all(
          (await readdir(logs)).map(async (name) => readFile(join(logs, name), 'utf8')),
        )
      ).join('');
      for (const key of ['daemon.future', 'presence.newer']) {
        expect(lines.split(`"key":"${key}"`)).toHaveLength(2);
      }
      expect(await readFile(settingsPath, 'utf8')).toBe(text);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a token failure after the store opened closes the store and frees daemon.lock',
    async ({ expect }) => {
      const dataDir = await freshDir();
      await mkdir(join(dataDir, 'daemon-token'));
      const refused = track(startMain(dataDir));

      expect(await refused.exited).toBe(1);
      expect(stderrLines(refused)).toHaveLength(1);
      expect(stderrLines(refused)[0]).toMatch(/^daemon\.token: /);
      expect(await exists(join(dataDir, 'state-poe2.db'))).toBe(true);
      expect(await walLeft(dataDir)).toEqual([]);
      await rm(join(dataDir, 'daemon-token'), { recursive: true });
      expect(await lockIsFree(dataDir)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );
});
