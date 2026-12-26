// @layer unit. S8 final review W2: the ninja module over a fake context: enabled false, a built transport, poe2Running, acquireOf with no bank and the rng, its job defined through ctx.jobs (S10 R2).
import { LeagueIdSchema, type LeagueId } from '@exile-workbench/contracts';
import type { TradeTransport } from '@exile-workbench/trade';
import { createJob, type M2Job } from '@exile-workbench/workers';
import { fastify } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import type { Clock } from '../../adapters/clock.ts';
import type { BaseContext, DaemonView, GameView, Peers } from '../../define-module.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { earlierRow } from './full-pass.testkit.ts';
import { acquireOf, ninjaModule, poe2Running } from './index.ts';
import { testHubParts } from '../../hub-bus.testing.ts';
import { testSettingsReader } from '../../settings-file.testing.ts';

const INTERVAL_MS = 30_000;
const TICKS = 3;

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

/** A fake clock that keeps every armed timer, so a test fires them by hand. */
const timerClock = () => {
  const armed: { ms: number; fn: () => void }[] = [];
  const clock = {
    nowMs: () => 1_800_000_000_000,
    monoMs: () => 0,
    sleep: async () => Promise.resolve(),
    setTimer: (ms: number, fn: () => void) => {
      armed.push({ ms, fn });
      return () => undefined;
    },
    random: () => 0.5,
    runId: () => '0'.repeat(32),
  } as const satisfies Clock;
  return { clock, armed };
};

const gameOf = (running: boolean | null, game?: 'poe1' | 'poe2'): GameView =>
  game === undefined ? { running, reportedAtMs: null } : { running, reportedAtMs: null, game };

const peersOf = (overrides: Partial<Peers> = {}): Peers => ({
  game: () => gameOf(true, 'poe2'),
  recordViolation: () => undefined,
  bankStatus: () => null,
  ...overrides,
});

const contextOf = (options: {
  readonly clock: Clock;
  readonly ninja: TradeTransport | null;
  readonly peers: Peers;
  readonly league?: LeagueId;
  /** Every job the module defined through ctx.jobs.define (S10 R2). */
  readonly defined?: M2Job[];
}): BaseContext => ({
  name: 'ninja',
  // S17 Task 13: the module awaits its EE2 routes' register. pluginTimeout 0 keeps avvio off the real setTimeout (unit layer).
  routes: useZodProvider(fastify({ pluginTimeout: 0 })),
  logger: pino({ level: 'silent' }),
  clock: options.clock,
  store: {
    meta: { get: unused, put: unused, putDurable: unused },
    archive: { append: unused, appendAnswer: unused, writable: unused, read: unused },
    ninja: { insertPass: unused, newest: () => ({ ok: true, value: [] }), payloadOf: unused },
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
    ninja: options.ninja,
  },
  gameData: { ok: false, error: 'not built' },
  poe2League: () => options.league ?? null,
  ownAccounts: () => [],
  dataDir: 'ew-test-data',
  binDir: 'ew-test-bin',
  ...testHubParts(),
  settingsFile: testSettingsReader(),
  jobs: {
    // The registry's in-process job on the context's clock, as the jobs module builds it.
    define: (spec) => {
      if (spec.kind === 'child') {
        throw new Error('ninja defines no child job');
      }
      const clock = options.clock;
      const engine = createJob(spec, {
        clock: { now: clock.monoMs, setTimer: clock.setTimer },
        wallMs: clock.nowMs,
        rng: clock.random,
      });
      const job: M2Job = {
        ...engine,
        stop: async () => {
          engine.stop();
          await Promise.resolve();
        },
      };
      options.defined?.push(job);
      return job;
    },
    state: { get: unused, put: unused },
  },
  daemon: { view, stop: () => undefined },
  status: { fail: () => undefined, off: () => undefined },
  peers: options.peers,
});

/** A built ninja transport that counts its sends. */
const countingTransport = () => {
  const sent = { count: 0 };
  const transport = {
    identity: { id: 'own', account: null, exit: 'direct' },
    send: async () => {
      sent.count += 1;
      return Promise.reject(new Error('no send expected'));
    },
  } as const satisfies TradeTransport;
  return { transport, sent };
};

const flush = async (): Promise<void> => {
  for (let tick = 0; tick < 20; tick += 1) {
    await Promise.resolve();
  }
};

describe('poe2Running', () => {
  it('answers null for an unknown report, true only for PoE2 running, false for PoE1 or a closed game', () => {
    expect(poe2Running(gameOf(null, 'poe2'))).toBeNull();
    expect(poe2Running(gameOf(true))).toBeNull();
    expect(poe2Running(gameOf(true, 'poe2'))).toBe(true);
    expect(poe2Running(gameOf(true, 'poe1'))).toBe(false);
    expect(poe2Running(gameOf(false, 'poe2'))).toBe(false);
  });
});

describe('acquireOf', () => {
  it('answers stopped with no bank and hands the request to the bank when one runs', async () => {
    const req = {
      identity: 'own',
      family: 'ninja',
      priority: 'background',
      origin: 'test',
    } as const;
    const signal = new AbortController().signal;
    await expect(acquireOf(peersOf())(req, signal)).resolves.toEqual({ kind: 'stopped' });

    const seen: unknown[] = [];
    const bankAcquire: NonNullable<Peers['bankAcquire']> = async (r) => {
      seen.push(r);
      return Promise.resolve({ kind: 'stopped' });
    };
    await acquireOf(peersOf({ bankAcquire }))(req, signal);
    expect(seen).toEqual([req]);
  });
});

describe('ninjaModule', () => {
  it('with enabled false registers, arms its first wake from the clock adapter rng inside the interval, reports the row disabled and sends nothing', async () => {
    const { clock, armed } = timerClock();
    const { transport, sent } = countingTransport();

    const defined: M2Job[] = [];
    const started = await ninjaModule.start(
      contextOf({ clock, ninja: transport, peers: peersOf(), defined }),
      { enabled: false },
    );

    expect(armed).toHaveLength(1);
    const [first] = armed;
    expect(first?.ms).toBeGreaterThanOrEqual(0);
    expect(first?.ms).toBeLessThanOrEqual(INTERVAL_MS);
    expect(started.provides?.workers).toBeUndefined();
    const rows = defined.map((job) => job.status());
    expect(rows.map((r) => ({ name: r.name, enabled: r.enabled }))).toEqual([
      { name: 'ninja-poe2', enabled: false },
    ]);
    first?.fn();
    await flush();
    expect(sent.count).toBe(0);
    await started.stop?.();
  });

  it('with a built transport, PoE2 running and no bank, ticks send nothing while no league is configured (R2)', async () => {
    const { clock, armed } = timerClock();
    const { transport, sent } = countingTransport();

    const defined: M2Job[] = [];
    const started = await ninjaModule.start(
      contextOf({ clock, ninja: transport, peers: peersOf(), defined }),
      {},
    );

    for (let tick = 0; tick < TICKS; tick += 1) {
      armed.at(-1)?.fn();
      await flush();
    }
    expect(sent.count).toBe(0);
    const row = defined[0]?.status();
    expect(row?.enabled).toBe(true);
    expect(row?.lastOutcome).toBe('unchanged');
    expect(started.provides?.ninja?.passAgeMs()).toBeNull();
    expect(started.provides?.ninja?.uniquesAgeMs()).toBeNull();
    await started.stop?.();
  });

  it('with the league configured in the context, a granted bank and PoE2 running, the first tick reads presence and sends one GET through ctx.trade.ninja', async () => {
    const { clock, armed } = timerClock();
    const { transport, sent } = countingTransport();
    const reads = { game: 0 };
    const peers = peersOf({
      game: () => {
        reads.game += 1;
        return gameOf(true, 'poe2');
      },
      bankAcquire: async () => Promise.resolve({ kind: 'granted' }),
    });

    const started = await ninjaModule.start(
      contextOf({ clock, ninja: transport, peers, league: LeagueIdSchema.parse('Dawn') }),
      {},
    );
    armed.at(-1)?.fn();
    await flush();

    expect(reads.game).toBeGreaterThan(0);
    expect(sent.count).toBe(1);
    await started.stop?.();
  });

  // S16 A16, review W3: the module wires the settings module's leagueEpochMs peer into its view.
  it('A16: the view serves a stored pass until the PoE2 leagueEpochMs peer names a later epoch, then answers missing too-old', async () => {
    const { clock } = timerClock();
    const league = LeagueIdSchema.parse('Standard');
    const epoch: { ms: number | null } = { ms: null };
    const base = contextOf({
      clock,
      ninja: null,
      peers: peersOf({ leagueEpochMs: (game) => (game === 'poe2' ? epoch.ms : null) }),
      league,
    });
    const pass = earlierRow({
      league,
      id: 1,
      divineChaos: 100,
      wallMs: clock.nowMs() + 3_000_000,
      currencySha256: 'e'.repeat(64),
    });
    const newest: BaseContext['store']['ninja']['newest'] = () => ({ ok: true, value: [pass] });
    const ctx = { ...base, store: { ...base.store, ninja: { ...base.store.ninja, newest } } };
    const started = await ninjaModule.start(ctx, {});
    const ninja = started.provides?.ninja;
    expect(ninja?.view(league).kind).toBe('ready');
    epoch.ms = pass.first_download_ms + 1;
    expect(ninja?.view(league)).toMatchObject({ kind: 'missing', reason: 'too-old' });
    await started.stop?.();
  });

  it('register adds GET /hub/data/economy/lines and calls ctx.hub.screen for economy, item, dust and meta in order with their titles, games and noData', async () => {
    const { clock } = timerClock();
    const { transport } = countingTransport();
    const ctx = contextOf({ clock, ninja: transport, peers: peersOf() });
    const screen = vi.spyOn(ctx.hub, 'screen');

    const started = await ninjaModule.start(ctx, {});
    await ctx.routes.ready();

    expect(ctx.routes.hasRoute({ method: 'GET', url: '/hub/data/economy/lines' })).toBe(true);
    expect(screen.mock.calls.map(([s]) => s)).toEqual([
      {
        id: 'economy',
        section: 'market',
        title: 'Economy',
        games: ['poe1', 'poe2'],
        noData: {},
      },
      {
        id: 'item',
        section: 'market',
        title: 'Item',
        games: ['poe1'],
        noData: { poe1: 'this page is not built yet' },
      },
      {
        id: 'dust',
        section: 'market',
        title: 'Dust',
        games: ['poe1'],
        noData: { poe1: 'this page is not built yet' },
      },
      {
        id: 'meta',
        section: 'market',
        title: 'Meta',
        games: ['poe1', 'poe2'],
        noData: { poe1: 'this page is not built yet', poe2: 'this page is not built yet' },
      },
    ]);
    await started.stop?.();
    await ctx.routes.close();
  });
});
