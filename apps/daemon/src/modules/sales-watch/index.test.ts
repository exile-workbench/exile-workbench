// @layer module. The sales-watch module over a hand-built context (S12c R19): the job defined through ctx.jobs, GET /sales
// added, an absent section defined disabled, and the module stop awaiting the job's stop.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { createJob, type JobSpec, type M2Job } from '@exile-workbench/workers';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext, DaemonView } from '../../define-module.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { salesWatchModule } from './index.ts';
import { SalesWatchSettingsSchema } from './settings.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';

const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const T0 = 1_793_016_000_000;

const unused = (): never => {
  throw new Error('not used');
};

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 0,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [],
});

const clock = {
  nowMs: () => T0,
  monoMs: () => 0,
  sleep: async () => Promise.resolve(),
  setTimer: () => () => undefined,
  random: () => 0.5,
  runId: () => '0'.repeat(32),
} as const satisfies Clock;

const rig = () => {
  const specs: JobSpec[] = [];
  const gate: { release: () => void } = { release: () => undefined };
  const define = (spec: JobSpec): M2Job => {
    specs.push(spec);
    if (spec.kind === 'child') {
      throw new Error('sales-watch defines no child job');
    }
    const engine = createJob(spec, {
      clock: { now: clock.monoMs, setTimer: clock.setTimer },
      wallMs: clock.nowMs,
      rng: clock.random,
    });
    return {
      ...engine,
      stop: async () => {
        engine.stop();
        const stopped = Promise.withResolvers<undefined>();
        gate.release = () => {
          stopped.resolve(undefined);
        };
        await stopped.promise;
      },
    };
  };
  const routes = useZodProvider(fastify());
  const ctx: BaseContext = {
    name: 'sales-watch',
    routes,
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
    poe2League: () => LEAGUE,
    ownAccounts: () => ['Seller1#0001'],
    dataDir: 'ew-test-data',
    binDir: 'ew-test-bin',
    settingsFile: testSettingsReader(),
    jobs: { define, state: { get: unused, put: unused } },
    daemon: { view, stop: () => undefined },
    status: { fail: () => undefined, off: () => undefined },
    peers: { game: unused, recordViolation: unused, bankStatus: () => null },
    ...testHubParts('sales-watch'),
  };
  return { ctx, specs, routes, gate };
};

describe('sales-watch module', () => {
  it('register defines one job sales-watch-poe2 through ctx.jobs, adds GET /sales, an absent section defines it disabled, and the module stop awaits the job stop', async () => {
    const r = rig();
    const started = await salesWatchModule.start(r.ctx, SalesWatchSettingsSchema.parse({}));
    expect(r.specs).toHaveLength(1);
    expect(r.specs[0]).toMatchObject({
      name: 'sales-watch-poe2',
      kind: 'in-process',
      game: 'poe2',
    });
    expect(r.specs[0]?.enabled()).toBe(false);
    expect(r.routes.hasRoute({ method: 'GET', url: '/sales' })).toBe(true);
    expect(typeof started.provides?.salesWatch?.soldMap).toBe('function');

    const on = rig();
    await salesWatchModule.start(on.ctx, { enabled: true });
    expect(on.specs[0]?.enabled()).toBe(true);

    const state = { stopped: false };
    const stopping = started.stop?.().then(() => {
      state.stopped = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(state.stopped).toBe(false);
    r.gate.release();
    await stopping;
    expect(state.stopped).toBe(true);
    await r.routes.close();
    await on.routes.close();
  });

  it('register adds the sales screen', async () => {
    const r = rig();
    const started = await salesWatchModule.start(r.ctx, SalesWatchSettingsSchema.parse({}));
    expect(r.ctx.hub.screens()).toEqual([
      {
        id: 'sales',
        section: 'sell',
        title: 'Sales',
        games: ['poe1', 'poe2'],
        noData: {},
        module: 'sales-watch',
      },
    ]);
    // The rig's job stop waits on its gate, as the first test shows.
    const stopping = started.stop?.();
    r.gate.release();
    await stopping;
    await r.routes.close();
  });
});
