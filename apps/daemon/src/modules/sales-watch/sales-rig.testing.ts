// Test rig (S28 Task 7): the registered sales-watch module over a real store per game, the real trade clients on one counted
// transport and a hand-built shop per game.
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  type BankStatus,
  type Game,
} from '@exile-workbench/contracts';
import type { ShopWatchPeer } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import {
  createTradeClient,
  type TradeClientOf,
  type TradeTransport,
  type Trade2ClientDeps,
} from '@exile-workbench/trade';
import { createJob, type InProcessSpec, type TickOutcome } from '@exile-workbench/workers';
import { pino } from 'pino';
import { z } from 'zod';
import type { BaseContext } from '../../define-module.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { basePeers, testModuleContext } from '../../module-context.testing.ts';
import { salesWatchModule } from './index.ts';

export const LEAGUES = {
  poe1: LeagueIdSchema.parse('Mercenaries'),
  poe2: LeagueIdSchema.parse('Fate of the Vaal'),
} as const;
const T0 = 1_793_016_000_000;
/** The first two records of the synthetic tape. */
export const SOLD = [
  ListingIdSchema.parse('0123456789abcdef'.repeat(4)),
  ListingIdSchema.parse('fedcba9876543210'.repeat(4)),
] as const;
const unused = (): never => {
  throw new Error('not used');
};

/** A shop with a baseline, the two sold listings and one unsold. */
const shopOf = (game: Game): ShopWatchPeer => ({
  account: () => 'Seller1#0001',
  listings: () => ({
    ok: true,
    // The last one is of no record: the spend gate stays open.
    value: [...SOLD, ListingIdSchema.parse('d'.repeat(64))].map((listingId) => ({
      league: LEAGUES[game],
      listingId,
      account: 'Seller1#0001',
      firstSeenMs: 1,
      lastSeenMs: 1,
      goneAtMs: null,
      goneKind: null,
      ask: null,
    })),
  }),
  lastBaseline: () => ({
    id: 1,
    ts: T0,
    league: LEAGUES[game],
    account: 'Seller1#0001',
    total: 3,
    seen: 3,
    baseline: true,
    refusal: null,
    stamped: 0,
    added: 0,
  }),
});

/** The history answer of the shared PoE1-shape tape. */
const historyAnswer = (): Uint8Array =>
  new TextEncoder().encode(
    readFixture('packages/contracts/fixtures/trade2/history/poe1-shape-synthetic.json'),
  );

type RigBank = Pick<Trade2ClientDeps, 'acquire' | 'observe'>;
type Acquired = Parameters<RigBank['acquire']>[0];

const openBank = (): RigBank => ({
  acquire: async () => Promise.resolve({ kind: 'granted' }),
  observe: () => undefined,
});

const clientDeps = (
  test: TestStore,
  parts: {
    readonly transport: TradeTransport;
    readonly bank: RigBank;
    readonly acquired: Acquired[];
  },
): Trade2ClientDeps => {
  const { transport, bank, acquired } = parts;
  const sequence = { n: 0 };
  return {
    acquire: async (request, ...rest) => {
      acquired.push(request);
      return bank.acquire(request, ...rest);
    },
    observe: bank.observe,
    transport,
    session: async () => Promise.resolve({ ok: true, value: 'fixture-session-value-0123456789' }),
    // The memory test store's archive refuses a PoE1 record: one stub pointer for either game.
    appendRecord: async () =>
      Promise.resolve({ ok: true, value: { file: 'history.jsonl', offset: 0, length: 1 } }),
    archiveWritable: async () => Promise.resolve(true),
    clock: {
      mono: { now: () => test.mono.monoMs(), setTimer: () => () => undefined },
      wall: { now: () => T0 },
    },
    rng: () => {
      sequence.n += 1;
      return `record-${String(sequence.n)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  };
};

const clientsOf = (
  stores: Readonly<Record<Game, TestStore>>,
  parts: Parameters<typeof clientDeps>[1],
): { readonly [K in Game]: TradeClientOf<K> } => ({
  poe1: createTradeClient(clientDeps(stores.poe1, parts), { game: 'poe1' }),
  poe2: createTradeClient(clientDeps(stores.poe2, parts), { game: 'poe2' }),
});

export type SalesRig = {
  readonly stores: Readonly<Record<Game, TestStore>>;
  /** Every request path that reached the transport, in order. */
  readonly sent: readonly string[];
  /** Every grant either client asked the bank for, in order. */
  readonly acquired: readonly Acquired[];
  readonly logs: Readonly<Record<string, unknown>>[];
  readonly specs: readonly InProcessSpec[];
  readonly started: Awaited<ReturnType<typeof salesWatchModule.start>>;
  /** Runs one tick of the named job to its end, both stores' clocks turned. */
  readonly tick: (job: string) => Promise<TickOutcome>;
};

/** The module's log lines, parsed. */
const loggerInto = (logs: Readonly<Record<string, unknown>>[]): BaseContext['logger'] =>
  pino(
    { level: 'info', base: null, timestamp: false },
    {
      write: (line: string) => {
        const parsed = parseJson(line, z.record(z.string(), z.unknown()), 'log line');
        if (parsed.ok) {
          logs.push(parsed.value);
        }
      },
    },
  );

/** The jobs api: every defined spec kept, no engine ever woken. */
const jobsInto = (specs: InProcessSpec[]): BaseContext['jobs'] => ({
  define: (spec) => {
    if (spec.kind === 'child') {
      throw new Error('sales-watch defines no child job');
    }
    specs.push(spec);
    return {
      ...createJob(spec, {
        clock: { now: () => 0, setTimer: () => () => undefined },
        wallMs: () => T0,
        rng: () => 0.5,
      }),
      stop: async () => Promise.resolve(),
    };
  },
  state: { get: unused, put: unused },
});

/** Runs one tick to its end: every store commit lands on the writer's next fake monotonic turn. */
const runTick = async (
  spec: InProcessSpec | undefined,
  stores: SalesRig['stores'],
): Promise<TickOutcome> => {
  if (spec === undefined) {
    throw new Error('no such job');
  }
  const state = { done: false };
  const pending = spec.tick(new AbortController().signal).finally(() => {
    state.done = true;
  });
  for (let turn = 0; turn < 400 && !state.done; turn += 1) {
    await stores.poe1.mono.advanceAsync(0);
    await stores.poe2.mono.advanceAsync(0);
  }
  return pending;
};

/** One transport counting each request path, answering the tape. */
const countedInto = (
  sent: string[],
  headers: () => Readonly<Record<string, string>>,
): TradeTransport => ({
  identity: { id: 'own', account: 'Seller1#0001', exit: 'direct' },
  send: async (req) => {
    sent.push(req.path);
    return Promise.resolve({
      ok: true,
      value: {
        status: 200,
        headers: { 'content-type': 'application/json', ...headers() },
        body: historyAnswer(),
      },
    });
  },
});

export const salesRig = async (
  opened: TestStore[],
  o: {
    readonly settings: unknown;
    readonly parts?: Partial<BaseContext>;
    readonly peers?: Partial<BaseContext['peers']>;
    readonly bankStatus?: () => BankStatus | null;
    /** The transport both clients send through, over the counted one. */
    readonly guard?: (inner: TradeTransport) => TradeTransport;
    /** The bank both clients ask, absent = one that grants all. */
    readonly bank?: RigBank;
    /** The rate-limit headers of each answer. */
    readonly headers?: () => Readonly<Record<string, string>>;
  },
): Promise<SalesRig> => {
  const stores = {
    poe1: createTestStore({ folders: migrationFolders(), now: T0 }),
    poe2: createTestStore({ folders: migrationFolders(), now: T0 }),
  };
  opened.push(stores.poe1, stores.poe2);
  const sent: string[] = [];
  const counted = countedInto(sent, o.headers ?? (() => ({})));
  const transport = o.guard?.(counted) ?? counted;
  const acquired: Acquired[] = [];
  const clients = clientsOf(stores, { transport, bank: o.bank ?? openBank(), acquired });
  const shops = { poe1: shopOf('poe1'), poe2: shopOf('poe2') };
  const specs: InProcessSpec[] = [];
  const logs: Readonly<Record<string, unknown>>[] = [];
  const ctx = testModuleContext('sales-watch', {
    logger: loggerInto(logs),
    store: stores.poe2.store,
    storeFor: (game) => ({ ok: true, value: stores[game].store }),
    poe2League: () => LEAGUES.poe2,
    leagueOf: (game) => LEAGUES[game],
    peers: {
      ...basePeers(),
      bankStatus: o.bankStatus ?? (() => null),
      trade2: clients.poe2,
      tradeFor: (game) => clients[game],
      shopWatch: shops.poe2,
      shopWatchFor: (game) => shops[game],
      ...o.peers,
    },
    jobs: jobsInto(specs),
    ...o.parts,
  });
  const started = await salesWatchModule.start(ctx, o.settings);
  return {
    stores,
    sent,
    acquired,
    logs,
    specs,
    started,
    tick: async (name) =>
      runTick(
        specs.find((s) => s.name === name),
        stores,
      ),
  };
};

/** [ledger rows, stamps] of a game's store in its own league. */
export const ledgerOf = (rig: SalesRig, game: Game): readonly [number, number] => {
  const { salesWatch } = rig.stores[game].store;
  const page = salesWatch.salesPage(LEAGUES[game], null, 500);
  const stamps = salesWatch.newestStamps(LEAGUES[game], null);
  return [page.ok ? page.value.rows.length : -1, stamps.ok ? stamps.value.length : -1];
};
