// @layer unit. S5 R25, AC48: the Store's production reads run timed on the read connection, a read over 1000 ms raises longReads and logs its query name.
import { describe, expect, it } from 'vitest';
import {
  itemHash,
  LeagueIdSchema,
  PRICE_RUN_VERSION,
  QueryIdSchema,
} from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../testing/fake-clocks.ts';
import { MemoryArchive } from '../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../testing/migrated-db.ts';
import type { StoreLogger } from './deps.ts';
import type { AskRecord } from './pricing/queries.ts';
import { wrapReadConnection } from './read-conn.ts';
import { DERIVERS } from './rebuild/derivers.ts';
import type { Settings } from './settings/settings.ts';
import { assembleStore, type Store } from './store.ts';

const LEAGUE = LeagueIdSchema.parse('Standard');
const QUERY = QueryIdSchema.parse('q-slow');
// AC48: one ms over the long-read mark.
const SLOW_MS = 1001;

type Harness = {
  readonly store: Store;
  readonly warned: { readonly obj: object; readonly msg: string }[];
  /** Runs `read` while every monotonic read moves the clock by 1001 ms. */
  readonly slowly: <T>(read: () => T) => T;
  readonly mono: FakeMonoClock;
};

const harness = (): Harness => {
  const mono = new FakeMonoClock();
  const base = fakeStoreClocks(new FakeWallClock(1_793_016_000_000), mono);
  const slow = { on: false, extra: 0 };
  const clocks = {
    ...base,
    monoMs: () => {
      if (slow.on) {
        slow.extra += SLOW_MS;
      }
      return base.monoMs() + slow.extra;
    },
  };
  const warned: { obj: object; msg: string }[] = [];
  const logger: StoreLogger = {
    info: () => undefined,
    warn: (obj, msg) => warned.push({ obj, msg }),
    error: () => undefined,
  };
  const noSettings: Settings = {
    read: () => ({ v: 1 }),
    update: async () =>
      Promise.resolve({ ok: false, error: { code: 'store.settings', detail: 'no schemas' } }),
  };
  const db = migratedMemoryDb(M1_FOLDERS);
  const store = assembleStore({
    db,
    readDb: wrapReadConnection(db, clocks, logger),
    archiveFs: new MemoryArchive(mono),
    settings: noSettings,
    clocks,
    logger,
    path: ':memory:',
    quickCheck: null,
    durableFull: false,
    readWorker: null,
    tailRepair: false,
    derivers: DERIVERS,
  });
  const slowly = <T>(read: () => T): T => {
    slow.on = true;
    try {
      return read();
    } finally {
      slow.on = false;
    }
  };
  return { store, warned, slowly, mono };
};

describe('store reads', () => {
  it('meta.get, pricing.cachedAnswer and trade.listingsOf each raise longReads and log their name when slow', async () => {
    const h = harness();

    expect(h.store.meta.get('fast')).toEqual({ ok: true, value: null });
    expect(h.store.health().longReads).toBe(0);
    h.slowly(() => h.store.meta.get('slow'));
    h.slowly(() =>
      h.store.pricing.cachedAnswer({
        league: LEAGUE,
        rung0Hash: 'r',
        windowMs: 1000,
        rulesV: 1,
        ownKey: 'k',
      }),
    );
    h.slowly(() => h.store.trade.listingsOf(LEAGUE, [QUERY]));

    expect(h.store.health().longReads).toBe(3);
    expect(h.warned.filter((line) => line.msg === 'store long read')).toEqual([
      { obj: { query: 'meta.get', ms: SLOW_MS }, msg: 'store long read' },
      { obj: { query: 'pricing.cachedAnswer', ms: SLOW_MS }, msg: 'store long read' },
      { obj: { query: 'trade.listingsOf', ms: SLOW_MS }, msg: 'store long read' },
    ]);
    await h.store.close();
  });

  it('S13: the Store carries liquidity, whose reads run timed on the read connection and answer store.read when they throw', async () => {
    const h = harness();

    // The M1 schema has no liquidity tables: the read throws inside `timed` and answers Err.
    expect(h.store.liquidity.view('L', null)).toEqual({ ok: true, value: new Map() });
    expect(h.store.liquidity.progress()).toMatchObject({
      ok: false,
      error: { code: 'store.read' },
    });
    await h.store.close();
  });

  it('a recordAsk while a paid answer is held reads its committed rows timed as pricing.pruneCommitted', async () => {
    const h = harness();
    const ask = (n: number): AskRecord => ({
      kind: 'run',
      ts: 1_793_016_000_000 + n,
      runId: `run-${String(n)}`,
      replayOf: null,
      league: LEAGUE,
      origin: 'panel',
      itemHash: itemHash('ring'),
      itemText: 'ring',
      rung0Hash: 'r',
      category: 'ring',
      status: 'ok',
      answer: '{}',
      answerV: PRICE_RUN_VERSION,
      refusal: null,
      searches: 1,
      fetches: 1,
      rulesV: 1,
      ownKey: 'k',
    });

    const first = h.store.pricing.recordAsk(ask(1));
    const second = h.slowly(async () => h.store.pricing.recordAsk(ask(2)));
    await h.mono.advanceAsync(0);

    expect((await Promise.all([first, second])).every((result) => result.ok)).toBe(true);
    expect(h.warned).toContainEqual({
      obj: { query: 'pricing.pruneCommitted', ms: SLOW_MS },
      msg: 'store long read',
    });
    await h.store.close();
  });
});
