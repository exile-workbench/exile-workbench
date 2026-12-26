// @layer module. S14 AC2, AC11, R1, R2, R9: the hub module marks itself off with the listing's reason and answers 404 with no build, and GET /hub/screens lists the registered screens in order with their modules.
import type { HubScreen } from '@exile-workbench/contracts';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { Clock } from '../../adapters/clock.ts';
import { createBus } from '../../bus.ts';
import type { BaseContext, DaemonView } from '../../define-module.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';
import { createServer } from '../../http/server.ts';
import { createScreenRegistry, type ScreenRegistry } from '../../screens-registry.ts';
import type { HubBuild } from '../../start/hub-build.ts';
import { hubModule } from './index.ts';
import { openPaths } from './documents.ts';

const PORT = 17871;
const TOKEN = '3c'.repeat(32);
const HOST = { host: `127.0.0.1:${String(PORT)}` } as const;

const unused = (): never => {
  throw new Error('not used');
};

const clock = {
  nowMs: () => 0,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0,
  runId: () => 'run',
} as const satisfies Clock;

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'abc',
  port: PORT,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [],
});

type Row = { state: string; reason: string | null };

// The hub module's context over `app`, and the registry row its status writes.
const contextOver = (
  app: FastifyInstance,
  hubBuild: BaseContext['hubBuild'],
  registry: ScreenRegistry,
): { readonly context: BaseContext; readonly row: Row } => {
  const row: Row = { state: 'starting', reason: null };
  const context: BaseContext = {
    name: 'hub',
    routes: app,
    logger: pino({ level: 'silent' }),
    clock,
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
      jobs: {
        insertRun: unused,
        newestRuns: unused,
        newestChanged: unused,
        runsPage: unused,
        getState: unused,
        putState: unused,
      },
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
    poe2League: () => null,
    ownAccounts: () => [],
    dataDir: 'ew-test-data',
    binDir: 'ew-test-bin',
    ...testHubParts('hub'),
    settingsFile: testSettingsReader(),
    hub: registry.contextFor('hub'),
    hubBuild,
    hubHost: {
      token: TOKEN,
      bus: createBus({ nowMs: () => 0, log: { warn: () => undefined, info: () => undefined } }),
    },
    jobs: { define: unused, state: { get: unused, put: unused } },
    status: {
      fail: (error) => {
        row.state = 'failed';
        row.reason = error.message;
      },
      off: (reason) => {
        row.state = 'off';
        row.reason = reason;
      },
    },
    daemon: { view, stop: () => undefined },
    peers: {
      game: () => ({ running: null, reportedAtMs: null }),
      recordViolation: () => undefined,
      bankStatus: () => null,
    },
  };
  return { context, row };
};

// Values a test made, handed back once to the afterEach that disposes of them.
const createHeld = <T>(): { readonly add: (item: T) => void; readonly take: () => T[] } => {
  const items: T[] = [];
  return {
    add: (item) => {
      items.push(item);
    },
    take: () => items.splice(0),
  };
};
const opened = createHeld<FastifyInstance>();
afterEach(async () => {
  await Promise.all(opened.take().map(async (app) => app.close()));
});

const started = async (
  hubBuild: BaseContext['hubBuild'],
  registry = createScreenRegistry(),
): Promise<{ app: FastifyInstance; row: Row; stop: (() => Promise<void>) | undefined }> => {
  const open = openPaths(hubBuild.ok ? hubBuild.value : null);
  const app = createServer({
    port: PORT,
    token: TOKEN,
    logger: pino({ level: 'silent' }),
    open: (method, url) => method === 'GET' && url !== undefined && open.has(url),
  });
  opened.add(app);
  const { context, row } = contextOver(app, hubBuild, registry);
  const result = await hubModule.start(context, {});
  await app.ready();
  return { app, row, stop: result.stop };
};

const screen = (id: string): HubScreen => ({
  id,
  section: 'sell',
  title: id.toUpperCase(),
  games: ['poe2'],
  noData: {},
});

describe('hub module', () => {
  it('an absent build or a refused listing marks the row off with the reason and GET /hub/ answers 404 the Hub is not built', async () => {
    for (const reason of [
      'the Hub is not built: C:\\x\\hub is absent',
      'index.html holds 2 placeholders, the Hub build needs exactly 1',
    ]) {
      const { app, row } = await started({ ok: false, error: reason });
      expect(row).toEqual({ state: 'off', reason });
      const res = await app.inject({ method: 'GET', url: '/hub/', headers: HOST });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ code: 'not_found', message: 'the Hub is not built' });
    }
    const build: HubBuild = {
      documents: new Map([['/hub/', { head: '<html><head>', tail: '</head></html>' }]]),
      assets: new Map(),
    };
    const { app, row, stop } = await started({ ok: true, value: build });
    expect(row.state).toBe('starting');
    expect((await app.inject({ method: 'GET', url: '/hub/', headers: HOST })).statusCode).toBe(200);
    expect(stop).toBeTypeOf('function');
  });

  it('GET /hub/screens with the token answers b, a, c in registration order with each module name', async () => {
    const registry = createScreenRegistry();
    registry.contextFor('sell').screen(screen('b'));
    registry.contextFor('run').screen(screen('a'));
    registry.contextFor('sell').screen(screen('c'));
    registry.close();
    const { app } = await started({ ok: false, error: 'no build' }, registry);

    const res = await app.inject({
      method: 'GET',
      url: '/hub/screens',
      headers: { ...HOST, 'x-apt-token': TOKEN },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ok: true,
      screens: [
        { ...screen('b'), module: 'sell' },
        { ...screen('a'), module: 'run' },
        { ...screen('c'), module: 'sell' },
      ],
    });
    const anonymous = await app.inject({ method: 'GET', url: '/hub/screens', headers: HOST });
    expect(anonymous.statusCode).toBe(401);
  });
});
