// @layer module. S18 R1, AC2: the grading module among presence, status, jobs and backup, as modules-*.test.ts compose several modules; the start succeeds and /status.workers holds its child job.
// eslint-disable-next-line no-restricted-imports -- AC2 builds and removes its own temp data folder (S18 R1)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LeagueIdSchema, parseJson, StatusSchema, type Status } from '@exile-workbench/contracts';
import type { JobsStore } from '@exile-workbench/store';
import type { Spawn } from '@exile-workbench/workers';
import { fastify, type FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { Clock } from './adapters/clock.ts';
import { defineModule, type DaemonModule, type DaemonView } from './define-module.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { registerModules, type ModuleRun, type RegistryRow } from './modules.ts';
import { backupModule } from './modules/backup/index.ts';
import { gradingModule } from './modules/grading/index.ts';
import { jobsDefinition } from './modules/jobs/index.ts';
import { presenceModule } from './modules/presence/index.ts';
import { statusModule } from './modules/status/index.ts';
import { testSettingsReader } from './settings-file.testing.ts';

const NOW_MS = 1_800_000_000_000;
const DAWN = LeagueIdSchema.parse('Dawn');

const stillClock = {
  nowMs: () => NOW_MS,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

const unused = (): never => {
  throw new Error('not used');
};

// The jobs tables of a fresh folder: no rows, no state.
const emptyJobsStore = (): JobsStore => ({
  insertRun: async () => Promise.resolve({ ok: true, value: { id: 1 } }),
  newestRuns: () => ({ ok: true, value: [] }),
  newestChanged: () => ({ ok: true, value: null }),
  runsPage: () => ({ ok: true, value: [] }),
  getState: () => ({ ok: true, value: null }),
  putState: () => undefined,
});

// No child is started: presence stays unknown, so every child job pauses.
const noSpawn: Spawn = () => {
  throw new Error('no child is started in this test');
};

type Rig = {
  readonly app: FastifyInstance;
  readonly rows: readonly RegistryRow[];
  readonly stopAll: () => Promise<void>;
};

// presence, status, jobs, backup and grading through the registry run, in modules.ts order.
const startRig = async (dataDir: string): Promise<Rig> => {
  const app = useZodProvider(fastify());
  const modules: readonly DaemonModule[] = [
    presenceModule,
    statusModule,
    defineModule(jobsDefinition({ spawn: noSpawn })),
    backupModule,
    gradingModule,
  ];
  const rows = modules.map((m): RegistryRow => ({ name: m.name, state: 'starting', error: null }));
  const view = (): DaemonView => ({
    version: '0.1.0',
    revision: 'test',
    port: 0,
    uptimeMs: 0,
    ready: true,
    store: null,
    modules: rows,
  });
  const contextFor: ModuleRun['contextFor'] = (name) => ({
    name,
    routes: app,
    logger: pino({ level: 'silent' }),
    clock: stillClock,
    dataDir,
    binDir: 'C:\\ew-test-bin',
    ...testHubParts(),
    settingsFile: testSettingsReader(),
    store: {
      meta: { get: unused, put: unused, putDurable: unused },
      archive: { append: unused, appendAnswer: unused, writable: unused, read: unused },
      ninja: { insertPass: unused, newest: unused, payloadOf: unused },
      pricing: {
        recordAsk: unused,
        cachedAnswer: unused,
        checksByIds: unused,
        recordMarketWatchRun: unused,
      },
      health: unused,
      marketWatch: { queueView: unused, defer: unused, passTail: unused },
      liquidity: {
        view: unused,
        progress: unused,
        learn: unused,
        consume: unused,
        rebuild: unused,
      },
      reads: { run: unused },
      jobs: emptyJobsStore(),
      shopWatch: {
        recordPoll: unused,
        newestPolls: unused,
        listings: unused,
        newestAsks: unused,
        judgeInputs: unused,
      },
      salesWatch: { record: unused, newestStamps: unused, salesPage: unused },
    },
    trade: {
      transports: [],
      session: null,
      ownError: null,
      ninja: null,
    },
    gameData: { ok: false, error: 'not built' },
    poe2League: () => DAWN,
    ownAccounts: () => [],
    daemon: { view, stop: () => undefined },
  });
  const stops: (() => Promise<void>)[] = [];
  const run = await registerModules({
    modules,
    rows,
    contextFor,
    settingsFor: () => ({}),
    onStop: (_name, stop) => {
      stops.push(stop);
    },
  });
  expect(run).toEqual({ ok: true, value: undefined });
  await app.ready();
  const stopAll = async (): Promise<void> => {
    for (const stop of stops.toReversed()) {
      await stop();
    }
    await app.close();
  };
  return { app, rows, stopAll };
};

const getStatus = async (app: FastifyInstance): Promise<Status> => {
  const answer = await app.inject({ method: 'GET', url: '/status' });
  const parsed = parseJson(answer.body, StatusSchema, 'Status');
  if (!parsed.ok) {
    throw new Error(`GET /status fails Status: ${JSON.stringify(parsed.error.issues)}`);
  }
  return parsed.value;
};

describe('grading module', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('with jobs, backup and grading registered the start succeeds and /status.workers holds a grading-poe2 row of kind child with progress null', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-grading-module-'));
    dirs.push(dataDir);
    const rig = await startRig(dataDir);
    expect(rig.rows.find((row) => row.name === 'grading')).toEqual({
      name: 'grading',
      state: 'ready',
      error: null,
    });
    const status = await getStatus(rig.app);
    expect(status.workers.map((row) => [row.name, row.kind, row.progress])).toEqual([
      ['backup', 'child', null],
      ['grading-poe2', 'child', null],
    ]);
    expect(status.workers[1]).toMatchObject({ game: 'poe2', enabled: true, lastTick: null });
    await rig.stopAll();
  });
});
