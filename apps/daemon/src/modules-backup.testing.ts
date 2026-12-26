// The backup registry rig (S10 R23, S25 fix-round W5): presence, status, jobs (a fake spawn) and backup through the registry run, over a temp data folder, with PoE1's store open or failed behind storeFor.
import { parseJson, StatusSchema, type Game, type Status } from '@exile-workbench/contracts';
import type { JobRunInsert, JobsStore } from '@exile-workbench/store';
import type { Spawn } from '@exile-workbench/workers';
import { fastify, type FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { expect } from 'vitest';
import type { Clock } from './adapters/clock.ts';
import {
  defineModule,
  type BaseContext,
  type DaemonModule,
  type DaemonView,
} from './define-module.ts';
import { testHubParts } from './hub-bus.testing.ts';
import { useZodProvider } from './http/zod-provider.ts';
import { registerModules, type ModuleRun, type RegistryRow } from './modules.ts';
import { backupModule } from './modules/backup/index.ts';
import { jobsDefinition } from './modules/jobs/index.ts';
import { presenceModule } from './modules/presence/index.ts';
import { statusModule } from './modules/status/index.ts';
import { testSettingsReader } from './settings-file.testing.ts';

const NOW_MS = 1_800_000_000_000;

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

// The jobs tables of a fresh folder: no rows, no state, each insert recorded and answering the next id.
const emptyJobsStore = (inserted: JobRunInsert[]): JobsStore => {
  const ids = { next: 1 };
  return {
    insertRun: async (row) => {
      inserted.push(row);
      const id = ids.next;
      ids.next += 1;
      return Promise.resolve({ ok: true, value: { id } });
    },
    newestRuns: () => ({ ok: true, value: [] }),
    newestChanged: () => ({ ok: true, value: null }),
    runsPage: () => ({ ok: true, value: [] }),
    getState: () => ({ ok: true, value: null }),
    putState: () => undefined,
  };
};

/** A child that never writes and closes only when killed: every spawn's exe and args recorded. */
export const fakeSpawn = () => {
  const spawned: (readonly string[])[] = [];
  const spawn: Spawn = (req) => {
    spawned.push([req.exe, ...req.args]);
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
  return { spawn, spawned };
};

const storeOf = (jobs: JobsStore): BaseContext['store'] => ({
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
  liquidity: { view: unused, progress: unused, learn: unused, consume: unused, rebuild: unused },
  reads: { run: unused },
  jobs,
  shopWatch: {
    recordPoll: unused,
    newestPolls: unused,
    listings: unused,
    newestAsks: unused,
    judgeInputs: unused,
  },
  salesWatch: { record: unused, newestStamps: unused, salesPage: unused },
});

/** S25 R7: storeFor and leagueOf as the root sets them, PoE1's store open or failed; absent = an M2 context with neither. */
const gameParts = (
  store: BaseContext['store'],
  poe1: 'open' | 'failed' | undefined,
): Pick<BaseContext, 'storeFor' | 'leagueOf'> => {
  if (poe1 === undefined) {
    return {};
  }
  const storeFor: NonNullable<BaseContext['storeFor']> = (game: Game) =>
    game === 'poe2' || poe1 === 'open'
      ? { ok: true, value: store }
      : { ok: false, error: { code: 'store.unavailable', game } };
  return { storeFor, leagueOf: () => null };
};

/** Every module's context of the rig: the store's jobs record each insert into `inserted`, nothing else of the store runs. */
const contextForOf = (o: {
  readonly app: FastifyInstance;
  readonly rows: readonly RegistryRow[];
  readonly dataDir: string;
  readonly poe1: 'open' | 'failed' | undefined;
  readonly inserted: JobRunInsert[];
}): ModuleRun['contextFor'] => {
  const view = (): DaemonView => ({
    version: '0.1.0',
    revision: 'test',
    port: 0,
    uptimeMs: 0,
    ready: true,
    store: null,
    modules: o.rows,
  });
  const store = storeOf(emptyJobsStore(o.inserted));
  return (name) => ({
    name,
    routes: o.app,
    logger: pino({ level: 'silent' }),
    clock: stillClock,
    dataDir: o.dataDir,
    binDir: 'C:\\ew-test-bin',
    ...testHubParts(),
    settingsFile: testSettingsReader(),
    store,
    ...gameParts(store, o.poe1),
    trade: {
      transports: [],
      session: null,
      ownError: null,
      ninja: null,
    },
    gameData: { ok: false, error: 'not built' },
    poe2League: () => null,
    ownAccounts: () => [],
    daemon: { view, stop: () => undefined },
  });
};
export type Rig = {
  readonly app: FastifyInstance;
  readonly rows: readonly RegistryRow[];
  readonly stopAll: () => Promise<void>;
  /** One module's own stop, as the close stack calls it. */
  readonly stopOf: (name: string) => () => Promise<void>;
  /** Every job_runs row written, in order. */
  readonly inserted: readonly JobRunInsert[];
};

/** presence, status, jobs (with the given spawn) and backup through the registry run, as modules.ts lists them. */
export const startRig = async (o: {
  readonly dataDir: string;
  readonly backup: unknown;
  readonly spawn: Spawn;
  readonly poe1?: 'open' | 'failed';
  /** A module run after jobs and before backup. */
  readonly beforeBackup?: DaemonModule;
}): Promise<Rig> => {
  const app = useZodProvider(fastify());
  const modules: readonly DaemonModule[] = [
    presenceModule,
    statusModule,
    defineModule(jobsDefinition({ spawn: o.spawn })),
    ...(o.beforeBackup === undefined ? [] : [o.beforeBackup]),
    backupModule,
  ];
  const rows = modules.map((m): RegistryRow => ({ name: m.name, state: 'starting', error: null }));
  const inserted: JobRunInsert[] = [];
  const contextFor = contextForOf({ app, rows, dataDir: o.dataDir, poe1: o.poe1, inserted });
  const stops: { readonly name: string; readonly stop: () => Promise<void> }[] = [];
  const run = await registerModules({
    modules,
    rows,
    contextFor,
    settingsFor: (name) => (name === 'backup' ? o.backup : {}),
    onStop: (name, stop) => {
      stops.push({ name, stop });
    },
  });
  expect(run).toEqual({ ok: true, value: undefined });
  await app.ready();
  const stopAll = async (): Promise<void> => {
    for (const entry of stops.toReversed()) {
      await entry.stop();
    }
    await app.close();
  };
  const stopOf = (name: string): (() => Promise<void>) => {
    const found = stops.find((entry) => entry.name === name);
    if (found === undefined) {
      throw new Error(`module ${name} handed no stop`);
    }
    return found.stop;
  };
  return { app, rows, stopAll, stopOf, inserted };
};

/** GET /status parsed by its contract. */
export const getStatus = async (app: FastifyInstance): Promise<Status> => {
  const answer = await app.inject({ method: 'GET', url: '/status' });
  const parsed = parseJson(answer.body, StatusSchema, 'Status');
  if (!parsed.ok) {
    throw new Error(`GET /status fails Status: ${JSON.stringify(parsed.error.issues)}`);
  }
  return parsed.value;
};

/** Promise turns enough for a run-now to reach its spawn. */
export const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 50; turn += 1) {
    await Promise.resolve();
  }
};

/** POST /game/presence: the game closed. Answers the status code. */
export const reportClosed = async (app: FastifyInstance): Promise<number> =>
  (
    await app.inject({
      method: 'POST',
      url: '/game/presence',
      payload: { running: false, atMs: NOW_MS, game: 'poe2' },
    })
  ).statusCode;

/** POST /jobs/<job>/run. Answers the status code. */
export const runNow = async (app: FastifyInstance, job: string): Promise<number> =>
  (await app.inject({ method: 'POST', url: `/jobs/${job}/run`, payload: {} })).statusCode;
