// @layer module. S12c R19, R22 / AC20, AC22, AC23: the composed daemon (runMain) over a temp data folder registers
// sales-watch after shop-watch and jobs, lists its worker row, provides the salesWatch peer, keys the bank's own identity
// by the first own account shop-watch watches, shows a composed sold stamp on GET /my-market, and with background off
// meets the bank's refusal and sends nothing.
// lift-verified 2026-10-31 no-restricted-imports fires on node:fs/promises without it
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder and reads its token
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOOPBACK_TIMEOUT_MS, loopbackFetch } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  ListingIdSchema,
  MyMarketAnswerSchema,
  StatusSchema,
  type WorkerStatus,
} from '@exile-workbench/contracts';
import type { ShopPollWrite } from '@exile-workbench/store';
import type { Grant } from '@exile-workbench/trade';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClock } from './adapters/clock.ts';
import { runMain } from './compose.ts';
import { defineModule, type BaseContext, type DaemonModule, type Peers } from './define-module.ts';
import { MODULES } from './modules.ts';
import { jobsDefinition } from './modules/jobs/index.ts';
import { createStoreLog, openDaemonStore } from './start/store.ts';

const SRC = fileURLToPath(new URL('./', import.meta.url));
const READY = /daemon\.ready: 127\.0\.0\.1:(\d+)/;
const TEST_TIMEOUT_MS = 30_000;
// A run's outcome is awaited in real time: a count of reads goes red under gate load.
const WAIT_MS = 10_000;
const LEAGUE_NAME = 'Fate of the Vaal';
const LEAGUE = LeagueIdSchema.parse(LEAGUE_NAME);
const HISTORY_PATH = '/api/trade2/history/';
const SOLD_AT_MS = Date.UTC(2026, 9, 31, 12, 0, 0);

type Daemon = { readonly port: number; readonly token: string; readonly exited: Promise<number> };

type Seen = {
  /** The URL of every request the own transport handed the fake http: the one way out of the daemon. */
  readonly https: string[];
  readonly peers: Peers[];
  readonly provided: Peers['salesWatch'][];
  /** The composed store every module's context holds, as sales-watch got it. */
  readonly stores: BaseContext['store'][];
};

const seenOf = (): Seen => ({ https: [], peers: [], provided: [], stores: [] });

/** One baseline poll of account a that saw `ids` (S12a R17), so shop-watch's peer lists them and lastBaseline holds. */
const baselinePoll = (ids: readonly string[]): ShopPollWrite => ({
  poll: {
    ts: SOLD_AT_MS - 3_600_000,
    league: LEAGUE,
    account: 'a',
    total: ids.length,
    searched: ids.length,
    resolved: 0,
    seen: ids.length,
    searches: 1,
    fetches: 1,
    stopped: null,
    baseline: true,
    delisted: false,
    refusal: null,
    collapseTotal: null,
    collapsePolls: null,
    stamped: 0,
    added: ids.length,
    stockHash: 'h',
    evidence: '',
  },
  seenIds: ids.map((id) => ListingIdSchema.parse(id)),
  stamps: [],
});

/** Seeds the data folder's store before compose, as a previous daemon run left it, then closes it. */
const seedBefore = async (dataDir: string, ids: readonly string[]): Promise<void> => {
  const opened = await openDaemonStore({
    dataDir,
    clock: createClock(),
    modules: [],
    log: createStoreLog(),
    tailRepair: false,
  });
  if (!opened.ok) {
    throw new Error(`${opened.error.reason}: ${opened.error.detail}`);
  }
  try {
    const recorded = await opened.value.shopWatch.recordPoll(baselinePoll(ids));
    expect(recorded.ok).toBe(true);
  } finally {
    await opened.value.close();
  }
};

/** The registry's modules, the jobs module with a spawn that must not run, sales-watch's start observed. */
const modulesOf = (seen: Seen): readonly DaemonModule[] =>
  MODULES.map((m) => {
    if (m.name === 'jobs') {
      return defineModule(
        jobsDefinition({
          spawn: () => {
            throw new Error('no child in this test');
          },
        }),
      );
    }
    if (m.name !== 'sales-watch') {
      return m;
    }
    return {
      ...m,
      start: async (ctx, raw) => {
        const started = await m.start(ctx, raw);
        seen.peers.push(ctx.peers);
        seen.stores.push(ctx.store);
        seen.provided.push(started.provides?.salesWatch);
        return started;
      },
    };
  });

const startDaemon = async (dataDir: string, seen: Seen): Promise<Daemon> => {
  const out: string[] = [];
  const port = Promise.withResolvers<number>();
  const exited = runMain({
    argv: ['--data-dir', dataDir, '--port', '0'],
    localAppData: undefined,
    mainDir: SRC,
    hubDir: 'ew-test-no-hub',
    modules: modulesOf(seen),
    build: { version: '0.0.0', revision: 'test' },
    trade: {
      transports: [],
    },
    http: async (url) => {
      seen.https.push(url);
      return Promise.reject(new Error('no network in tests'));
    },
    gameData: { dir: SRC, bundleUrl: new URL('./no-ee2-core.mjs', import.meta.url) },
    io: {
      stdout: (text) => {
        out.push(text);
        const found = READY.exec(out.join(''))?.[1];
        if (found !== undefined) {
          port.resolve(Number(found));
        }
      },
      stderr: (text) => {
        out.push(text);
      },
    },
  });
  exited.then(
    (code) => {
      port.reject(new Error(`daemon exited ${String(code)} before ready: ${out.join('')}`));
    },
    (error: unknown) => {
      port.reject(error);
    },
  );
  const bound = await port.promise;
  return { port: bound, token: await readFile(join(dataDir, 'daemon-token'), 'ascii'), exited };
};

const call = async (
  daemon: Daemon,
  request: { readonly method: 'GET' | 'POST'; readonly path: string; readonly json?: unknown },
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const json = request.json === undefined ? {} : { 'content-type': 'application/json' };
  const response = await loopbackFetch(daemon.port, request.path, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    method: request.method,
    headers: { 'x-apt-token': daemon.token, ...json },
    ...(request.json === undefined ? {} : { body: JSON.stringify(request.json) }),
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

/** The sales-watch row of /status, read until its run-now tick has an outcome or the reads run out. */
const ranRow = async (daemon: Daemon): Promise<WorkerStatus | undefined> => {
  const rowOf = async (): Promise<WorkerStatus | undefined> =>
    StatusSchema.parse((await call(daemon, { method: 'GET', path: '/status' })).body).workers.find(
      (row) => row.name === 'sales-watch-poe2',
    );
  return vi.waitFor(
    async () => {
      const row = await rowOf();
      if ((row?.lastOutcome ?? null) === null) {
        throw new Error(`not reached in ${String(WAIT_MS)} ms: the sales-watch run's outcome`);
      }
      return row;
    },
    { timeout: WAIT_MS, interval: 5 },
  );
};

/** AC22's daemon: one baseline and one unstamped own listing seeded before compose, sales-watch on, one run-now tick. */
const backgroundRun = async (
  dataDir: string,
  { background }: { readonly background: boolean },
): Promise<{ readonly row: WorkerStatus | undefined; readonly history: readonly string[] }> => {
  await writeFile(
    join(dataDir, 'settings.json'),
    JSON.stringify({
      // The contact builds the trade2 client (S3 R3), so the history call exists and only the bank can stop it.
      trade: { poe2League: LEAGUE_NAME, ownAccounts: ['a'], contact: 'user@example.com' },
      'sales-watch': { enabled: true },
      bank: { background: { enabled: background } },
    }),
  );
  await seedBefore(dataDir, ['L1']);
  const seen = seenOf();
  const daemon = await startDaemon(dataDir, seen);
  try {
    // The gate's inputs as the tick reads them: R6 passes, so only the bank can stop the call.
    const peer = seen.peers[0]?.shopWatch;
    expect(peer?.lastBaseline(LEAGUE)).toMatchObject({ baseline: true, account: 'a' });
    expect(typeof seen.peers[0]?.trade2?.history).toBe('function');
    // A stored session, so a granted call reaches the http (the own transport sends nothing without one).
    const saved = await call(daemon, {
      method: 'POST',
      path: '/trade/session',
      json: { poesessid: '0123456789abcdef0123456789abcdef' },
    });
    expect(saved).toEqual({ status: 200, body: { ok: true } });
    const run = await call(daemon, {
      method: 'POST',
      path: '/jobs/sales-watch-poe2/run',
      json: {},
    });
    expect(run).toEqual({ status: 202, body: { ok: true, run: 'started' } });
    const row = await ranRow(daemon);
    return { row, history: seen.https.filter((url) => url.includes(HISTORY_PATH)) };
  } finally {
    await call(daemon, { method: 'POST', path: '/shutdown' });
    expect(await daemon.exited).toBe(0);
  }
};

describe('compose sales-watch', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it(
    'the composed daemon with ownAccounts a, b builds the own identity with account a equal to shopWatch.account(), registers sales-watch after shop-watch, market-watch and jobs, lists the sales-watch-poe2 worker row, provides the salesWatch peer, and a run sends no request outside the fake transport',
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), 'ew-compose-sales-'));
      dirs.push(dataDir);
      await writeFile(
        join(dataDir, 'settings.json'),
        JSON.stringify({
          trade: { poe2League: 'Fate of the Vaal', ownAccounts: ['a', 'b'] },
          'sales-watch': { enabled: true },
          bank: { background: { enabled: true } },
        }),
      );
      const seen = seenOf();
      const daemon = await startDaemon(dataDir, seen);
      try {
        const status = StatusSchema.parse(
          (await call(daemon, { method: 'GET', path: '/status' })).body,
        );
        const names = status.modules.map((row) => row.name);
        const at = names.indexOf('sales-watch');
        expect(at).toBeGreaterThan(names.indexOf('shop-watch'));
        expect(at).toBeGreaterThan(names.indexOf('jobs'));
        expect(at).toBeGreaterThan(names.indexOf('market-watch'));
        expect(status.modules[at]).toEqual({ name: 'sales-watch', state: 'ready', error: null });
        expect(status.workers.find((row) => row.name === 'sales-watch-poe2')).toMatchObject({
          kind: 'in-process',
          game: 'poe2',
          enabled: true,
        });
        expect(seen.provided).toHaveLength(1);
        expect(typeof seen.provided[0]?.soldMap).toBe('function');

        // R22: the bank's own identity carries the account shop-watch watches, so a history acquire is granted.
        const peers = seen.peers[0];
        expect(peers?.shopWatch?.account()).toBe('a');
        const grant: Grant | undefined = await peers?.bankAcquire?.(
          {
            identity: 'own',
            family: 'history',
            priority: 'background',
            origin: 'sales-watch-poe2',
          },
          new AbortController().signal,
        );
        expect(grant).toEqual({ kind: 'granted' });

        const sales = await call(daemon, {
          method: 'GET',
          path: '/sales?league=Fate%20of%20the%20Vaal',
        });
        expect(sales).toEqual({
          status: 200,
          body: { ok: true, league: 'Fate of the Vaal', rows: [], next: null },
        });
        expect(seen.https).toEqual([]);
      } finally {
        await call(daemon, { method: 'POST', path: '/shutdown' });
        expect(await daemon.exited).toBe(0);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a listing stamped sold through the composed store reads sold with its at, amount and currency on GET /my-market',
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), 'ew-compose-sales-'));
      dirs.push(dataDir);
      await writeFile(
        join(dataDir, 'settings.json'),
        JSON.stringify({ trade: { poe2League: LEAGUE_NAME, ownAccounts: ['a'] } }),
      );
      await seedBefore(dataDir, ['L1', 'L2']);
      const seen = seenOf();
      const daemon = await startDaemon(dataDir, seen);
      try {
        const store = seen.stores[0];
        if (store === undefined) {
          throw new Error('sales-watch started with no store');
        }
        const L1 = ListingIdSchema.parse('L1');
        const written = await store.salesWatch.record({
          league: LEAGUE,
          firstSeen: SOLD_AT_MS + 60_000,
          rows: [
            {
              listingId: L1,
              soldAt: SOLD_AT_MS,
              priceAmount: 3,
              priceCurrency: 'divine',
              chaosValue: null,
              rateDivine: null,
              rateExalted: null,
              item: '{"name":"Item"}',
              archive: { file: 'trade2-history.jsonl', offset: 0, length: 2 },
              resultIndex: 0,
            },
          ],
          ownIds: new Set([L1]),
          stampedAt: SOLD_AT_MS + 60_000,
        });
        expect(written).toEqual({ ok: true, value: { inserted: 1, stamped: 1 } });

        const answer = await call(daemon, {
          method: 'GET',
          path: `/my-market?league=${encodeURIComponent(LEAGUE_NAME)}`,
        });
        expect(answer.status).toBe(200);
        const rows = MyMarketAnswerSchema.parse(answer.body).rows;
        expect(rows.map((row) => [row.listingId, row.sold])).toEqual([
          ['L1', { at: SOLD_AT_MS, amount: 3, currency: 'divine' }],
          ['L2', null],
        ]);
      } finally {
        await call(daemon, { method: 'POST', path: '/shutdown' });
        expect(await daemon.exited).toBe(0);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "with one shop_polls baseline row and one unstamped own listing seeded before compose (so the R6 gate passes and the history call reaches the bank), background.enabled false with sales-watch enabled meets the bank's background-off refusal and sends nothing, the fake transport counting 0 history requests, and the worker row answers yielded",
    async () => {
      const off = await mkdtemp(join(tmpdir(), 'ew-compose-sales-'));
      dirs.push(off);
      const refused = await backgroundRun(off, { background: false });
      expect(refused.row?.lastOutcome).toBe('yielded');
      expect(refused.history).toEqual([]);

      // The control: the same seed with background on reaches the http with one history request.
      const on = await mkdtemp(join(tmpdir(), 'ew-compose-sales-'));
      dirs.push(on);
      const sent = await backgroundRun(on, { background: true });
      expect(sent.history).toHaveLength(1);
      expect(sent.row?.lastOutcome).toBe('changed');
    },
    2 * TEST_TIMEOUT_MS,
  );
});
