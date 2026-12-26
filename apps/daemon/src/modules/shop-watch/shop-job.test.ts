// @layer module. The shop-watch tick over the scripted market and a real test store (S12a R1, R2, R14, AC4, AC5, AC14,
// AC15). AC14 runs through the real trade2 client over a transport written here, so the live ingest really runs.
import { LeagueIdSchema, ListingIdSchema, type LeagueId } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import {
  createTrade2Client,
  type ClientError,
  type TransportRequest,
  type TransportResponse,
} from '@exile-workbench/trade';
import type { TickOutcome } from '@exile-workbench/workers';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationFolders } from '../../migration-folders.ts';
import { createScriptedMarket, shopOf } from './scripted-market.ts';
import { ShopWatchSettingsSchema } from './settings.ts';
import { createShopTick, shopWatchJobSpec, type ShopTickDeps } from './shop-job.ts';

const T0 = 1_793_016_000_000;
const ACCOUNT = 'Placeholder#0001';
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');

const refused = {
  kind: 'refused',
  reason: 'budget',
  retryAfterMs: null,
  detail: 'background-ceiling',
} as const satisfies ClientError;

type Rig = {
  readonly test: TestStore;
  readonly logs: Record<string, unknown>[];
  readonly tick: () => Promise<TickOutcome>;
};

const rig = (
  opened: TestStore[],
  o: Partial<Pick<ShopTickDeps, 'ownAccounts' | 'league'>> & {
    readonly trade2?: (test: TestStore) => ReturnType<ShopTickDeps['trade2']>;
  },
): Rig => {
  const test = createTestStore({ folders: migrationFolders(), now: T0 });
  opened.push(test);
  const logs: Record<string, unknown>[] = [];
  const client = o.trade2?.(test);
  const run = createShopTick({
    trade2: () => client,
    store: test.store.shopWatch,
    ownAccounts: o.ownAccounts ?? (() => [ACCOUNT]),
    league: o.league ?? ((): LeagueId | null => LEAGUE),
    sleep: async () => Promise.resolve(),
    wallMs: () => test.wall.nowMs(),
    log: {
      info: (f) => logs.push({ ...f, level: 'info' }),
      warn: (f) => logs.push({ ...f, level: 'warn' }),
    },
    onCommitted: () => undefined,
  });
  // Every store commit lands on the writer's next fake monotonic turn: turn the clock until the tick ends.
  const tick = async (): Promise<TickOutcome> => {
    const pending = run(new AbortController().signal);
    const state = { done: false };
    const finished = pending.then(
      () => {
        state.done = true;
      },
      () => {
        state.done = true;
      },
    );
    for (let turn = 0; turn < 200 && !state.done; turn += 1) {
      await test.mono.advanceAsync(0);
    }
    await finished;
    return pending;
  };
  return { test, logs, tick };
};

const pollsOf = (test: TestStore): number => {
  const read = test.store.shopWatch.newestPolls(LEAGUE, ACCOUNT, 10);
  return read.ok ? read.value.length : -1;
};

const rowsOf = (test: TestStore): number => {
  const read = test.store.shopWatch.listings(LEAGUE, ACCOUNT, { gone: true });
  return read.ok ? read.value.length : -1;
};

const json = (status: number, body: unknown): TransportResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const entry = (id: string, account: string): Record<string, unknown> => ({
  id,
  listing: {
    indexed: '2026-10-31T06:00:00Z',
    account: { name: account },
    price: { type: '~price', amount: 1, currency: 'exalted' },
  },
  item: { name: `Item ${id}` },
});

describe('shop-watch tick', () => {
  const opened: TestStore[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('ownAccounts empty, holding only an empty name, or no poe2League sends no request, logs shop-watch.skipped with its reason once over two ticks and ends unchanged', async () => {
    const cases = [
      { ownAccounts: () => [], league: () => LEAGUE, reason: 'no-account' },
      { ownAccounts: () => [''], league: () => LEAGUE, reason: 'no-account' },
      { ownAccounts: () => [ACCOUNT], league: () => null, reason: 'no-league' },
    ] as const;
    for (const c of cases) {
      const market = createScriptedMarket({ listings: shopOf(5, { account: ACCOUNT }) });
      const r = rig(opened, { trade2: () => market, ownAccounts: c.ownAccounts, league: c.league });
      expect(await r.tick()).toBe('unchanged');
      expect(await r.tick()).toBe('unchanged');
      expect(market.searches.length + market.fetches.length).toBe(0);
      expect(r.logs).toEqual([{ event: 'shop-watch.skipped', reason: c.reason, level: 'info' }]);
    }
  });

  it('the spec reads name shop-watch-poe2, game poe2, interval 3600000, ceiling 10800000, jitter 0.1, stand-down 3600000, degraded after 32400000, presence ignore with unknown run, and every call carries priority background and origin shop-watch-poe2', async () => {
    expect(ShopWatchSettingsSchema.parse({})).toEqual({ enabled: false, poe1Enabled: false });
    const tick = async (): Promise<TickOutcome> => Promise.resolve('unchanged');
    const spec = shopWatchJobSpec({ enabled: () => false, tick });
    expect(spec).toMatchObject({
      kind: 'in-process',
      name: 'shop-watch-poe2',
      game: 'poe2',
      intervalMs: 3_600_000,
      ceilingMs: 10_800_000,
      jitter: 0.1,
      standDownMs: 3_600_000,
      degradedAfterMs: 32_400_000,
      presence: { policy: 'ignore', unknown: 'run' },
    });
    expect(spec.enabled()).toBe(false);

    const market = createScriptedMarket({ listings: shopOf(150, { account: ACCOUNT }) });
    const r = rig(opened, { trade2: () => market });
    expect(await r.tick()).toBe('changed');
    expect(market.searches.length).toBeGreaterThan(1);
    expect(market.fetches.length).toBeGreaterThan(1);
    const calls = [...market.searches, ...market.fetches];
    expect(calls.every((c) => c.priority === 'background' && c.origin === 'shop-watch-poe2')).toBe(
      true,
    );
    expect(pollsOf(r.test)).toBe(1);
    expect(rowsOf(r.test)).toBe(150);
  });

  it('one fetched listing of another account through the real trade2 client writes no shop_polls or my_listings row, newestAsks answers no own ask for it, logs shop-watch.foreign with count 1 and ends failed', async () => {
    const own = 'own0001';
    const foreign = 'foreign0001';
    const sent: TransportRequest[] = [];
    let sequence = 0;
    const clientOf = (test: TestStore): ReturnType<typeof createTrade2Client> =>
      createTrade2Client({
        acquire: async () => Promise.resolve({ kind: 'granted' }),
        observe: () => undefined,
        transport: {
          identity: { id: 'own', account: null, exit: 'direct' },
          send: async (req) => {
            sent.push(req);
            if (req.path.includes('/search/')) {
              return Promise.resolve({
                ok: true,
                value: json(200, { id: 'q1', result: [own, foreign], total: 2 }),
              });
            }
            const ids = /fetch\/([^?]+)/u.exec(req.path)?.[1]?.split(',') ?? [];
            const result = ids.map((id) => entry(id, id === foreign ? 'Other#0002' : ACCOUNT));
            return Promise.resolve({ ok: true, value: json(200, { result }) });
          },
        },
        session: async () =>
          Promise.resolve({ ok: true, value: 'fixture-session-value-0123456789' }),
        appendRecord: async (record, signal) => test.store.archive.append(record, signal),
        archiveWritable: async (signal) => test.store.archive.writable(signal),
        clock: {
          mono: { now: () => test.mono.monoMs(), setTimer: () => () => undefined },
          wall: { now: () => test.wall.nowMs() },
        },
        rng: () => {
          sequence += 1;
          return `record-${String(sequence)}`;
        },
        userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
        log: { warn: () => undefined },
      });
    const real = rig(opened, { trade2: clientOf });
    expect(await real.tick()).toBe('failed');
    expect(sent.some((req) => req.path.includes('/fetch/'))).toBe(true);
    expect(real.logs).toContainEqual({
      event: 'shop-watch.foreign',
      league: LEAGUE,
      count: 1,
      level: 'warn',
    });
    expect(pollsOf(real.test)).toBe(0);
    expect(rowsOf(real.test)).toBe(0);
    const asks = real.test.store.shopWatch.newestAsks(LEAGUE, [
      ListingIdSchema.parse(own),
      ListingIdSchema.parse(foreign),
    ]);
    expect(asks.ok && asks.value.size).toBe(0);
  });

  it('enumerated ids whose every describe fetch the bank refused write nothing and end yielded', async () => {
    const market = createScriptedMarket({
      listings: shopOf(25, { account: ACCOUNT }),
      fetchError: () => refused,
    });
    const r = rig(opened, { trade2: () => market });
    expect(await r.tick()).toBe('yielded');
    expect(market.fetches.length).toBeGreaterThan(0);
    expect(pollsOf(r.test)).toBe(0);
    expect(rowsOf(r.test)).toBe(0);
  });
});
