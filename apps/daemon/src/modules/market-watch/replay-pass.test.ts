// @layer module (a test store migrated with every module folder, a temp store file for AC17, fake transports). S12b
// R6, R12, R13, R14, AC13, AC14, AC17: the replay pass writes one row, its run row and its vanishes in one transaction.
// eslint-disable-next-line no-restricted-imports -- AC17 opens, closes and reopens a real store file in its own temp dir
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CurrencyIdSchema,
  itemHash,
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  PRICE_RUN_VERSION,
  PriceRunSchema,
  type ListingId,
} from '@exile-workbench/contracts';
import { PRICING_RULES_VERSION, type SourceRow } from '@exile-workbench/pricing';
import { openStore, type CheckTail, type OwnListing, type Store } from '@exile-workbench/store';
import { createTestStore } from '@exile-workbench/store/testing';
import { migrationFolders } from '../../migration-folders.ts';
import {
  bankRefusal,
  drive,
  fakeTransport,
  ggg400,
  ratesFor,
  recordedListings,
  sourceRun,
} from './market-watch-fakes.ts';
import { ownAccountsKey } from './own-key.ts';
import { replayPass, type PassDeps } from './replay-pass.ts';
import { marketWatchPorts } from './store-adapter.ts';

const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const MINE = ListingIdSchema.parse('mine0001');
const NOW = 1_793_016_000_000;
const silentLog = { warn: () => undefined } as const;

const listing = (): OwnListing => ({
  league: LEAGUE,
  listingId: MINE,
  account: 'Owner#0001',
  firstSeenMs: NOW - 3_600_000,
  lastSeenMs: NOW,
  goneAtMs: null,
  goneKind: null,
  ask: {
    atMs: NOW,
    amount: 9,
    currency: 'exalted',
    priceType: '~price',
    indexedAtMs: NOW,
    archive: { file: 'f', offset: 0, length: 1 },
    resultIndex: 0,
  },
});

const portsOf = (store: Store, passTail?: (t: CheckTail) => CheckTail) => {
  const ports = marketWatchPorts({
    shopWatch: {
      account: () => 'Owner#0001',
      listings: () => ({ ok: true, value: [listing()] }),
    },
    marketWatch: store.marketWatch,
    pricing: store.pricing,
    archive: store.archive,
    buildListingInput: () => ({ ok: false, error: { reason: 'not-ported', error: 'x' } }),
    salesWatch: () => undefined,
  });
  return passTail === undefined
    ? ports
    : {
        ...ports,
        passTail: (p: Parameters<typeof ports.passTail>[0]) => passTail(ports.passTail(p)),
      };
};

/** The source row a pass resends: a stored kind run of the given listings. */
const seedSource = async (store: Store, keep: readonly ListingId[]) => {
  const run = sourceRun(keep);
  const recorded = await store.pricing.recordAsk({
    kind: 'run',
    ts: NOW - 200_000_000,
    runId: run.runId,
    replayOf: null,
    league: LEAGUE,
    origin: 'market-watch',
    itemHash: itemHash('{"item":1}'),
    itemText: '{"item":1}',
    rung0Hash: 'rung0-mine',
    category: 'ring',
    status: run.status,
    answer: JSON.stringify(run),
    answerV: PRICE_RUN_VERSION,
    refusal: null,
    searches: 2,
    fetches: 3,
    rulesV: PRICING_RULES_VERSION,
    ownKey: ownAccountsKey([]),
  });
  if (!recorded.ok) {
    throw new Error('the source row was not written');
  }
  const rows = store.pricing.checksByIds([recorded.value.rowId]);
  const row: SourceRow | undefined = rows.ok ? rows.value[0] : undefined;
  if (row === undefined) {
    throw new Error('the source row cannot be read');
  }
  return { row, run };
};

const depsOf = (
  store: Store,
  transport: ReturnType<typeof fakeTransport>,
  passTail?: (t: CheckTail) => CheckTail,
): PassDeps => ({
  ports: portsOf(store, passTail),
  trade: transport.deps,
  league: LEAGUE,
  nowMs: () => NOW,
  runId: () => 'b'.repeat(32),
  underLowSinceMs: null,
  rates: () => ratesFor(recordedListings()),
  ownAccounts: () => [],
  logger: silentLog,
});

const ids = (n: number): ListingId[] =>
  Array.from({ length: n }, (_, i) => ListingIdSchema.parse(`other${String(i)}`));

/** S4 R48: a currency sweep of a page with more matches than it holds, answered with none. */
const NO_MATCH = { result: [], total: 0, listings: [] } as const;

describe('replay pass', () => {
  it('a written replay row has kind reprice, origin market-watch, replay_of the source id, item_text, item_hash, rung0_hash and category of the source, the current rules_v and own_key, and one runs row of kind replay', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const page = recordedListings();
    const source = await drive(
      mono,
      seedSource(
        store,
        page.slice(0, 3).map((l) => l.id),
      ),
    );
    const transport = fakeTransport([
      { result: page.map((l) => l.id), total: null, listings: page },
    ]);
    const result = await drive(mono, replayPass(listing(), source, depsOf(store, transport)));
    expect(result.kind).toBe('wrote');
    expect(transport.searches).toEqual([source.run.queryBody]);

    const view = store.marketWatch.queueView(LEAGUE);
    const runs = view.ok ? view.value.runs(MINE) : [];
    expect(runs.map((r) => r.kind)).toEqual(['replay']);
    const rows = store.pricing.checksByIds(runs.map((r) => r.checkId));
    expect(rows.ok ? rows.value[0] : null).toMatchObject({
      kind: 'reprice',
      itemText: source.row.itemText,
      itemHash: source.row.itemHash,
      rung0Hash: source.row.rung0Hash,
      category: source.row.category,
      rulesV: PRICING_RULES_VERSION,
      ownKey: ownAccountsKey([]),
      answerV: PRICE_RUN_VERSION,
    });
    await drive(mono, store.close());
  });

  it('a source keeping X, Y, Z and a complete search of total 40 holding Y appends X and Z with the source asks, and a next replay again lacking X writes no second X', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const page = recordedListings();
    const [x, y, z] = page.slice(0, 3).map((l) => l.id);
    if (x === undefined || y === undefined || z === undefined) {
      throw new Error('the recorded page holds fewer than 3 listings');
    }
    const source = await drive(mono, seedSource(store, [x, y, z]));
    const complete = { result: [y, ...ids(39)], total: 40, listings: page.slice(1) };
    // The module's own table, read inside the pass's transaction after its steps ran.
    const seen: unknown[][] = [];
    const reading = (tail: CheckTail): CheckTail => ({
      bytes: tail.bytes,
      run: (db, checkId) => {
        tail.run(db, checkId);
        seen.push(
          db
            .prepare(
              'SELECT listing_id, ask_amount, ask_currency FROM market_vanishes ORDER BY rowid',
            )
            .raw()
            .all(),
        );
      },
    });
    const first = await drive(
      mono,
      replayPass(
        listing(),
        source,
        depsOf(store, fakeTransport([complete, NO_MATCH, NO_MATCH]), reading),
      ),
    );
    expect(first).toMatchObject({ kind: 'wrote', vanished: 2 });
    const ask = source.run.listings[0];
    const rows = [
      [x, ask?.amount, ask?.currency],
      [z, ask?.amount, ask?.currency],
    ];
    expect(seen).toEqual([rows]);
    // The same replay again lacking X and Z: no second row per (league, listing, modVector).
    const second = await drive(
      mono,
      replayPass(
        listing(),
        source,
        depsOf(store, fakeTransport([complete, NO_MATCH, NO_MATCH]), reading),
      ),
    );
    expect(second.kind).toBe('wrote');
    expect(seen).toEqual([rows, rows]);
    const view = store.marketWatch.queueView(LEAGUE);
    expect(view.ok ? view.value.runs(MINE).length : 0).toBe(2);
    await drive(mono, store.close());
  });

  it('a writer failing between the price_checks row and the vanish rows leaves none of the pass rows after the store file is reopened', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-market-watch-ac17-'));
    // A fake clock: a short timer fires on the next microtask, a long one (a held store timer) never.
    const clock = { now: 0 };
    // A real store file on a fake clock: its timers fire on their own, nothing to turn.
    const mono = { advanceAsync: async () => Promise.resolve() } as const;
    const clocks = {
      nowMs: () => NOW,
      monoMs: () => clock.now,
      yieldMacrotask: async () => Promise.resolve(),
      setTimeout: (fn: () => void, ms: number) => {
        const live = { on: ms < 60_000 };
        clock.now += live.on ? ms : 0;
        queueMicrotask(() => {
          if (live.on) {
            fn();
          }
        });
        return () => {
          live.on = false;
        };
      },
    };
    const options = {
      dataDir,
      game: 'poe2',
      migrations: migrationFolders(),
      clocks,
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
      settingsSchemas: {},
    } as const;
    try {
      const opened = await drive(mono, openStore(options));
      if (!opened.ok) {
        throw new Error(`openStore: ${opened.error.detail}`);
      }
      const store = opened.value;
      const page = recordedListings();
      const [x, y, z] = page.slice(0, 3).map((l) => l.id);
      if (x === undefined || y === undefined || z === undefined) {
        throw new Error('the recorded page holds fewer than 3 listings');
      }
      const source = await drive(mono, seedSource(store, [x, y, z]));
      const failing = (tail: CheckTail): CheckTail => ({
        bytes: tail.bytes,
        run: (db, checkId) => {
          tail.run(db, checkId);
          throw Object.assign(new Error('constraint'), { code: 'SQLITE_CONSTRAINT' });
        },
      });
      const transport = fakeTransport([
        { result: [y, ...ids(39)], total: 40, listings: page },
        NO_MATCH,
        NO_MATCH,
      ]);
      const result = await drive(
        mono,
        replayPass(listing(), source, depsOf(store, transport, failing)),
      );
      expect(result.kind).toBe('refused-write');
      await drive(mono, store.close());

      const again = await drive(mono, openStore(options));
      if (!again.ok) {
        throw new Error(`reopen: ${again.error.detail}`);
      }
      const view = again.value.marketWatch.queueView(LEAGUE);
      expect(view.ok ? view.value.runs(MINE) : null).toEqual([]);
      const rows = again.value.pricing.checksByIds([source.row.id, source.row.id + 1]);
      expect(rows.ok ? rows.value.map((r) => r.id) : null).toEqual([source.row.id]);
      await drive(mono, again.value.close());
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('a bank refusal, a GGG 400, a transport failure, an invalid run and a throw each write no price_checks row and answer their miss class', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const page = recordedListings();
    const source = await drive(
      mono,
      seedSource(
        store,
        page.slice(0, 3).map((l) => l.id),
      ),
    );
    const ok = { result: page.map((l) => l.id), total: null, listings: page };
    const transportFailure = {
      ok: false,
      error: {
        kind: 'transport',
        cause: 'network',
        status: null,
        detail: 'ECONNRESET',
        retryAfterMs: null,
      },
    } as const;
    const cases = [
      { deps: depsOf(store, fakeTransport([bankRefusal()])), miss: 'bank-refused' },
      { deps: depsOf(store, fakeTransport([ggg400()])), miss: 'trade-error' },
      { deps: depsOf(store, fakeTransport([transportFailure])), miss: 'transport' },
      {
        deps: { ...depsOf(store, fakeTransport([ok])), runId: () => 'not-hex' },
        miss: 'invalid-run',
      },
      {
        deps: {
          ...depsOf(store, fakeTransport([ok])),
          rates: () => {
            throw new Error('rates gone');
          },
        },
        miss: 'thrown',
      },
    ] as const;
    for (const c of cases) {
      const result = await drive(mono, replayPass(listing(), source, c.deps));
      expect(result, c.miss).toMatchObject({ kind: 'missed', miss: c.miss });
    }
    const view = store.marketWatch.queueView(LEAGUE);
    expect(view.ok ? view.value.runs(MINE) : null).toEqual([]);
    expect(store.pricing.checksByIds([source.row.id + 1])).toEqual({ ok: true, value: [] });
    await drive(mono, store.close());
  });

  it('a page whose market hides cheaper asks is swept before it is priced, its row holding the swept price and the spend of both searches', async () => {
    const { store, mono } = createTestStore({ folders: migrationFolders(), now: NOW });
    const page = recordedListings();
    const pricedAt = (prefix: string, amount: number, currency: 'chaos' | 'exalted') =>
      page.map((l, n) => ({
        ...l,
        id: ListingIdSchema.parse(`${prefix}${String(n)}`),
        listing: {
          ...l.listing,
          price: { type: '~price', amount, currency: CurrencyIdSchema.parse(currency) },
        },
      }));
    const source = await drive(mono, seedSource(store, []));
    const shown = pricedAt('shown', 50, 'chaos');
    const hidden = pricedAt('hidden', 1, 'exalted');
    const transport = fakeTransport([
      { result: shown.map((l) => l.id), total: 90, listings: shown },
      { result: hidden.map((l) => l.id), total: 10, listings: hidden },
    ]);
    const result = await drive(mono, replayPass(listing(), source, depsOf(store, transport)));
    expect(result.kind).toBe('wrote');
    const view = store.marketWatch.queueView(LEAGUE);
    const rowIds = view.ok ? view.value.runs(MINE).map((r) => r.checkId) : [];
    const rows = store.pricing.checksByIds(rowIds);
    const answer = rows.ok ? rows.value[0]?.answer : null;
    const run = parseJson(answer ?? '', PriceRunSchema, 'PriceRun');
    // `ratesFor`: 1 exalted is 2 chaos.
    expect(run.ok ? [run.value.price?.amount, run.value.spend] : run.error).toEqual([
      2,
      { searches: 2, fetches: 2 },
    ]);
    expect(run.ok ? run.value.queryBody : null).toBe(source.run.queryBody);
    expect(transport.searches).toHaveLength(2);
    await drive(mono, store.close());
  });
});
