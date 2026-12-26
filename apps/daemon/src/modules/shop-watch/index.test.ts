// @layer module. The shop-watch module over a hand-built context (S12a R2, R27): the job defined through ctx.jobs, its
// stop awaited by the module's, and the peer's lastBaseline read at define.
import { LeagueIdSchema } from '@exile-workbench/contracts';
import type { ShopPollRow, ShopWatchStore } from '@exile-workbench/store';
import { createJob, type JobSpec, type M2Job } from '@exile-workbench/workers';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext, DaemonView } from '../../define-module.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { shopWatchModule } from './index.ts';

const ACCOUNT = 'Placeholder#0001';
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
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

const row = (id: number, o: { readonly baseline: boolean }): ShopPollRow => ({
  id,
  ts: T0 - id,
  league: LEAGUE,
  account: ACCOUNT,
  total: 10,
  searched: 10,
  resolved: 0,
  seen: 10,
  searches: 1,
  fetches: 1,
  stopped: null,
  baseline: o.baseline,
  delisted: false,
  refusal: null,
  collapseTotal: null,
  collapsePolls: null,
  stamped: 0,
  added: 0,
  stockHash: 'a'.repeat(64),
  evidence: '',
});

type Rig = {
  readonly ctx: BaseContext;
  readonly specs: JobSpec[];
  readonly reads: number[];
  /** Resolves the defined job's stop. */
  readonly release: () => void;
};

const rig = (rows: readonly ShopPollRow[]): Rig => {
  const specs: JobSpec[] = [];
  const reads: number[] = [];
  let release = (): void => undefined;
  const shopWatch: ShopWatchStore = {
    recordPoll: unused,
    newestPolls: (_league, _account, n) => {
      reads.push(n);
      return { ok: true, value: rows };
    },
    listings: unused,
    newestAsks: unused,
    judgeInputs: unused,
  };
  const define = (spec: JobSpec): M2Job => {
    specs.push(spec);
    if (spec.kind === 'child') {
      throw new Error('shop-watch defines no child job');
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
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    };
  };
  const ctx: BaseContext = {
    name: 'shop-watch',
    routes: useZodProvider(fastify()),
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
      shopWatch,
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
    ownAccounts: () => ['', ACCOUNT],
    dataDir: 'ew-test-data',
    binDir: 'ew-test-bin',
    ...testHubParts(),
    settingsFile: testSettingsReader(),
    jobs: { define, state: { get: unused, put: unused } },
    daemon: { view, stop: () => undefined },
    status: { fail: () => undefined, off: () => undefined },
    peers: { game: unused, recordViolation: unused, bankStatus: () => null },
  };
  return {
    ctx,
    specs,
    reads,
    release: () => {
      release();
    },
  };
};

describe('shop-watch module', () => {
  it('enabled false defines the job disabled, the module stop awaits the job stop, and the peer lastBaseline reads the newest baseline row at define', async () => {
    const r = rig([
      row(9, { baseline: false }),
      row(8, { baseline: true }),
      row(7, { baseline: true }),
    ]);
    const started = await shopWatchModule.start(r.ctx, { enabled: false });
    expect(r.specs).toHaveLength(1);
    expect(r.specs[0]).toMatchObject({ name: 'shop-watch-poe2', kind: 'in-process' });
    expect(r.specs[0]?.enabled()).toBe(false);
    expect(r.reads).toHaveLength(1);

    const peer = started.provides?.shopWatch;
    expect(peer?.account()).toBe(ACCOUNT);
    expect(peer?.lastBaseline(LEAGUE)).toMatchObject({ id: 8, baseline: true, seen: 10 });
    expect(r.reads).toHaveLength(1);

    const state = { stopped: false };
    const stopping = started.stop?.().then(() => {
      state.stopped = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(state.stopped).toBe(false);
    r.release();
    await stopping;
    expect(state.stopped).toBe(true);
  });
});
