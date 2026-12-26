// @layer module. The shop-watch store over the real writer behind the statement guard (S12a R17, R26, AC18, AC27).
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema, ListingIdSchema, type ListingId } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import type { SqlOp } from '../writer/ops.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { createShopWatchStore } from './shop-watch.ts';
import type { ShopPollWrite, ShopWatchStore } from './types.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const ACCOUNT = 'Placeholder#0001';
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;
const id = (text: string): ListingId => ListingIdSchema.parse(text);

type Harness = {
  readonly db: Database.Database;
  readonly store: ShopWatchStore;
  readonly record: (write: ShopPollWrite) => ReturnType<ShopWatchStore['recordPoll']>;
};

const harness = (wrap: (op: SqlOp) => SqlOp = (op) => op): Harness => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const db = migratedMemoryDb(fullSchemaFolders());
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const real = createWriter({
    db: guardWriterDb(db, MUTABLE_TABLES),
    appender,
    clocks,
    logger: silent,
  });
  const writer: Pick<Writer, 'submit'> = { submit: async (op) => real.submit(wrap(op)) };
  const store = createShopWatchStore({ writer, readDb: db, clocks });
  return {
    db,
    store,
    record: async (write) => {
      const result = store.recordPoll(write);
      await mono.advanceAsync(0);
      return result;
    },
  };
};

const poll = (
  ts: number,
  seenIds: readonly string[],
  stamps: ShopPollWrite['stamps'] = [],
): ShopPollWrite => ({
  poll: {
    ts,
    league: LEAGUE,
    account: ACCOUNT,
    total: seenIds.length,
    searched: seenIds.length,
    resolved: 0,
    seen: seenIds.length,
    searches: 1,
    fetches: 1,
    stopped: null,
    baseline: true,
    delisted: false,
    refusal: null,
    collapseTotal: null,
    collapsePolls: null,
    stamped: stamps.length,
    added: 0,
    stockHash: 'h',
    evidence: '',
  },
  seenIds: seenIds.map(id),
  stamps,
});

const ListingSchema = z.object({
  listing_id: z.string(),
  first_seen_ms: z.number(),
  last_seen_ms: z.number(),
  gone_at_ms: z.number().nullable(),
  gone_kind: z.string().nullable(),
  gone_poll_id: z.number().nullable(),
});
const listingRows = (db: Database.Database): unknown =>
  z
    .array(ListingSchema)
    .parse(
      db
        .prepare(
          'SELECT listing_id, first_seen_ms, last_seen_ms, gone_at_ms, gone_kind, gone_poll_id FROM my_listings ORDER BY listing_id',
        )
        .all(),
    );
const pollCount = (db: Database.Database): number =>
  z.number().parse(db.prepare('SELECT count(*) FROM shop_polls').pluck().get());

describe('shop-watch store', () => {
  it("a poll's row, new rows, last_seen_ms updates and stamps commit in one transaction, and an op made to fail after its first statement changes no shop_polls or my_listings row", async () => {
    const h = harness();
    expect(await h.record(poll(1_000, ['a1', 'a2', 'a3']))).toMatchObject({
      ok: true,
      value: { pollId: 1 },
    });
    const second = await h.record(
      poll(2_000, ['a1', 'a2'], [{ listingId: id('a3'), kind: 'vanished' }]),
    );
    expect(second).toEqual({ ok: true, value: { pollId: 2, relisted: [] } });
    expect(listingRows(h.db)).toEqual([
      {
        listing_id: 'a1',
        first_seen_ms: 1_000,
        last_seen_ms: 2_000,
        gone_at_ms: null,
        gone_kind: null,
        gone_poll_id: null,
      },
      {
        listing_id: 'a2',
        first_seen_ms: 1_000,
        last_seen_ms: 2_000,
        gone_at_ms: null,
        gone_kind: null,
        gone_poll_id: null,
      },
      {
        listing_id: 'a3',
        first_seen_ms: 1_000,
        last_seen_ms: 1_000,
        gone_at_ms: 2_000,
        gone_kind: 'vanished',
        gone_poll_id: 2,
      },
    ]);
    // A re-sighting clears the stamp and names it (R21).
    expect(await h.record(poll(3_000, ['a3']))).toEqual({
      ok: true,
      value: { pollId: 3, relisted: [{ listingId: 'a3', goneAtPollId: 2 }] },
    });

    // The op throws after its shop_polls insert: the writer's transaction rolls back whole.
    const failing = harness((op) => ({
      ...op,
      run: (db) => {
        let statements = 0;
        const counted = new Proxy(db, {
          get: (target, key, receiver): unknown => {
            if (key === 'prepare') {
              return (sql: string) => {
                statements += 1;
                if (statements > 1) {
                  throw new Error('planted failure after the first statement');
                }
                return target.prepare(sql);
              };
            }
            const member: unknown = Reflect.get(target, key, receiver);
            return typeof member === 'function' ? member.bind(target) : member;
          },
        });
        op.run(counted);
      },
    }));
    expect(await failing.record(poll(1_000, ['b1']))).toMatchObject({ ok: false });
    expect(pollCount(failing.db)).toBe(0);
    expect(listingRows(failing.db)).toEqual([]);
  });

  it('listings over 3 listed rows and 1 gone row answers the 3 in first_seen_ms order with their newest asks, gone true answers 4, and a failing read answers Err store.read', async () => {
    const h = harness();
    await h.record(poll(1_000, ['c2']));
    await h.record(poll(2_000, ['c2', 'c1', 'c9']));
    await h.record(poll(3_000, ['c2', 'c1', 'c9', 'c4']));
    await h.record(poll(4_000, ['c2', 'c1', 'c4'], [{ listingId: id('c9'), kind: 'delisted' }]));
    h.db
      .prepare(
        `INSERT INTO my_listing_asks (league, listing_id, at_ms, account, amount, currency, price_type, indexed_at_ms,
          archive_file, archive_offset, archive_length, result_index) VALUES (?, 'c1', 2000, ?, 5, 'exalted', '~price',
          NULL, 'f.jsonl', 0, 10, 3)`,
      )
      .run(LEAGUE, ACCOUNT);

    const listed = h.store.listings(LEAGUE, ACCOUNT, { gone: false });
    expect(listed.ok && listed.value.map((l) => l.listingId)).toEqual(['c2', 'c1', 'c4']);
    expect(listed.ok && listed.value[1]?.ask).toEqual({
      atMs: 2_000,
      amount: 5,
      currency: 'exalted',
      priceType: '~price',
      indexedAtMs: null,
      archive: { file: 'f.jsonl', offset: 0, length: 10 },
      resultIndex: 3,
    });
    const all = h.store.listings(LEAGUE, ACCOUNT, { gone: true });
    expect(all.ok && all.value.map((l) => l.listingId)).toEqual(['c2', 'c1', 'c9', 'c4']);

    h.db.close();
    expect(h.store.listings(LEAGUE, ACCOUNT, { gone: false })).toMatchObject({
      ok: false,
      error: { code: 'store.read' },
    });
  });
});
