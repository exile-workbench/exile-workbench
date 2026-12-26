// @layer module. my_listing_asks live through the archive ingest and rebuilt by S9's repair (S12a R15, R35, AC16, AC37).
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema, ListingIdSchema, QueryIdSchema } from '@exile-workbench/contracts';
import { flush } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import { createArchive, type Archive } from '../archive/facade.ts';
import { createReader } from '../archive/reader.ts';
import type { TradeArchiveRecord } from '../archive/types.ts';
import type { StoreLogger } from '../deps.ts';
import { repairFromArchive, type RepairReport } from '../rebuild/repair.ts';
import { ingestOp } from '../trade/ingest.ts';
import type { SqlOp } from '../writer/ops.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { createShopWatchStore } from './shop-watch.ts';
import type { ShopPollWrite, ShopWatchStore } from './types.ts';

const NOON = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const ACCOUNT = 'Placeholder#0001';
const STRANGER = 'Stranger#0002';
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

type Entry = { id: string; account: string; amount: number; indexed: string };

const fetchRecord = (
  n: number,
  entries: readonly (Entry | null)[],
  origin = 'shop-watch-poe2',
): TradeArchiveRecord => {
  const body = JSON.stringify({
    result: entries.map((e) =>
      e === null
        ? null
        : {
            id: e.id,
            listing: {
              indexed: e.indexed,
              account: { name: e.account },
              price: { type: '~price', amount: e.amount, currency: 'exalted' },
            },
            item: { name: 'Item' },
          },
    ),
  });
  return {
    v: 1,
    id: `rec-${String(n)}`,
    ts: NOON + n * 3_600_000,
    durationMs: 120,
    game: 'poe2',
    kind: 'fetch',
    identity: 'identity-1',
    priority: 'background',
    origin,
    league: LEAGUE,
    queryId: QueryIdSchema.parse('q-shop'),
    parentId: null,
    chunk: { index: 0, of: 1 },
    method: 'GET',
    url: 'https://example.invalid/api/trade2/fetch/x',
    requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
    requestBody: null,
    status: 200,
    responseHeaders: {},
    body,
    bodyBase64: null,
    bodyBytes: Buffer.byteLength(body, 'utf8'),
    outcome: 'ok',
  };
};

type Harness = {
  readonly db: Database.Database;
  readonly fs: MemoryArchive;
  readonly mono: FakeMonoClock;
  readonly writer: Writer;
  readonly archive: Archive;
  readonly shopWatch: ShopWatchStore;
};

const harness = (): Harness => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOON), mono);
  const fs = new MemoryArchive(mono);
  const db = migratedMemoryDb(fullSchemaFolders());
  const late: { writer: Writer | null } = { writer: null };
  const appender = createAppender({
    fs,
    clocks,
    logger: silent,
    onResult: (ok, detail) => late.writer?.noteAppend(ok, detail),
  });
  const writer = createWriter({ db, appender, clocks, logger: silent });
  late.writer = writer;
  const reader = createReader({ fs, logger: silent });
  const archive = createArchive({ appender, reader, writer, ingest: ingestOp, clocks });
  const shopWatch = createShopWatchStore({ writer, readDb: db, clocks });
  return { db, fs, mono, writer, archive, shopWatch };
};

const settle = async (h: Harness): Promise<void> => {
  await h.mono.advanceAsync(0);
  await h.writer.drain();
};

const append = async (h: Harness, record: TradeArchiveRecord): Promise<void> => {
  await h.archive.append(record, new AbortController().signal);
  await settle(h);
};

const own = (ts: number, ids: readonly string[]): ShopPollWrite => ({
  poll: {
    ts,
    league: LEAGUE,
    account: ACCOUNT,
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

const AskRowSchema = z.looseObject({ id: z.number() });
const askRows = (db: Database.Database): Record<string, unknown>[] =>
  z
    .array(AskRowSchema)
    .parse(db.prepare('SELECT * FROM my_listing_asks ORDER BY archive_offset, result_index').all())
    .map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => column !== 'id')));

/** S9's repair over the harness archive, its ops run in a transaction each, the pauses fired on the fake clock. */
const repair = async (h: Harness): Promise<RepairReport> => {
  const submit = async (op: SqlOp): Promise<{ ok: true; value: undefined }> => {
    h.db.transaction(() => {
      op.run(h.db);
    })();
    return Promise.resolve({ ok: true, value: undefined });
  };
  const box: { report: RepairReport | null } = { report: null };
  const done = repairFromArchive(
    {
      writer: { submit },
      archiveFs: h.fs,
      readDb: h.db,
      clocks: fakeStoreClocks(new FakeWallClock(NOON), h.mono),
      logger: silent,
      yieldMacrotask: async () => {
        await Promise.resolve();
      },
      stopped: () => false,
    },
    null,
  ).then((report) => {
    box.report = report;
  });
  for (let i = 0; i < 1000 && box.report === null; i += 1) {
    await flush(50);
    h.mono.advance(100);
  }
  await done;
  if (box.report === null) {
    throw new Error('repair did not finish');
  }
  return box.report;
};

const askEntry = (amount: number, indexed: string): Entry => ({
  id: 'own1',
  account: ACCOUNT,
  amount,
  indexed,
});

describe('my listing asks', () => {
  it("two polls fetching one own listing at an equal ask and a third with a new indexed and the same amount hold three rows with the page pointer and result index, the newest ask carries the new indexedAtMs, a foreign listing's archived fetch is never read as an own ask, and a page record whose append failed has no row", async () => {
    const h = harness();
    const recorded = h.shopWatch.recordPoll(own(NOON, ['own1']));
    await settle(h);
    expect(await recorded).toMatchObject({ ok: true });

    await append(h, fetchRecord(1, [null, askEntry(5, '2026-10-31T10:00:00Z')]));
    await append(h, fetchRecord(2, [askEntry(5, '2026-10-31T10:00:00Z')]));
    await append(h, fetchRecord(3, [askEntry(5, '2026-10-31T13:00:00Z')]));
    // A foreign listing with no my_listings row, and a newer row of own1 under another account.
    await append(
      h,
      fetchRecord(4, [
        { id: 'for1', account: STRANGER, amount: 1, indexed: '2026-10-31T14:00:00Z' },
        { id: 'own1', account: STRANGER, amount: 9, indexed: '2026-10-31T14:00:00Z' },
      ]),
    );
    // The fifth page's append fails: no line, so no row.
    h.fs.inject.enospc(1);
    await append(h, fetchRecord(5, [askEntry(7, '2026-10-31T15:00:00Z')]));

    const rows = askRows(h.db).filter((row) => row['listing_id'] === 'own1');
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row['result_index'])).toEqual([1, 0, 0, 1]);
    expect(rows.every((row) => row['archive_file'] === 'trade2-fetch/2026-10-31.jsonl')).toBe(true);
    expect(rows.filter((row) => row['account'] === ACCOUNT)).toHaveLength(3);

    const asks = h.shopWatch.newestAsks(LEAGUE, [
      ListingIdSchema.parse('own1'),
      ListingIdSchema.parse('for1'),
    ]);
    expect(asks.ok && [...asks.value.keys()]).toEqual(['own1']);
    expect(asks.ok && asks.value.get(ListingIdSchema.parse('own1'))).toMatchObject({
      atMs: NOON + 3 * 3_600_000,
      amount: 5,
      indexedAtMs: Date.parse('2026-10-31T13:00:00Z'),
    });
  });

  it('after three scripted polls repairFromArchive over their day file into an empty my_listing_asks rebuilds rows equal to the live rows in every column but id, a second repair inserts 0, and a fetch record of origin overlay yields none', async () => {
    const h = harness();
    const recorded = h.shopWatch.recordPoll(own(NOON, ['own1', 'own2']));
    await settle(h);
    expect(await recorded).toMatchObject({ ok: true });
    for (const n of [1, 2, 3]) {
      await append(
        h,
        fetchRecord(n, [
          askEntry(n, '2026-10-31T10:00:00Z'),
          { id: 'own2', account: ACCOUNT, amount: 2 * n, indexed: '2026-10-31T11:00:00Z' },
        ]),
      );
    }
    await append(h, fetchRecord(4, [askEntry(9, '2026-10-31T16:00:00Z')], 'overlay'));
    const live = askRows(h.db);
    expect(live).toHaveLength(6);

    h.db.exec('DELETE FROM my_listing_asks');
    expect(askRows(h.db)).toEqual([]);
    const first = await repair(h);
    expect(askRows(h.db)).toEqual(live);
    expect(first.refused).toEqual([]);
    expect(first.incomplete).toBeNull();

    const second = await repair(h);
    expect(second.files.every((file) => file.inserted === 0)).toBe(true);
    expect(askRows(h.db)).toEqual(live);
  });
});
