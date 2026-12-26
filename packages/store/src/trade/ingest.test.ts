// @layer unit. S5 R8, R11, AC22: a fetch record at 200 and ok appended through the facade writes one row per entry with the record's pointer.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import {
  LeagueIdSchema,
  parseJson,
  QueryIdSchema,
  Trade2FetchAnswerSchema,
  type Trade2FetchAnswer,
} from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import { createArchive, type Archive } from '../archive/facade.ts';
import { createReader } from '../archive/reader.ts';
import type { ArchiveRef, TradeArchiveRecord } from '../archive/types.ts';
import type { StoreLogger } from '../deps.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { ingestOp } from './ingest.ts';
import { createTradeStore } from './listings.ts';

const FIXTURE = 'packages/contracts/fixtures/trade2/f/fetch-securable.json';
const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const QUERY = QueryIdSchema.parse('q-securable');
const REF = {
  file: 'trade2-fetch/2026-10-26.jsonl',
  offset: 0,
  length: 10,
} as const satisfies ArchiveRef;
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const WrapperSchema = z.looseObject({ body: z.string() });

const recordedBody = (): string => {
  const wrapper = parseJson(readFixture(FIXTURE), WrapperSchema, 'fetch-securable wrapper');
  if (!wrapper.ok) {
    throw new Error('the fixture wrapper does not parse');
  }
  return wrapper.value.body;
};

const answerOf = (body: string): Trade2FetchAnswer => {
  const answer = parseJson(body, Trade2FetchAnswerSchema, 'Trade2FetchAnswer');
  if (!answer.ok) {
    throw new Error('the fixture answer does not parse');
  }
  return answer.value;
};

const fetchRecord = (
  body: string | null,
  extra: Partial<TradeArchiveRecord> = {},
): TradeArchiveRecord => ({
  v: 1,
  id: 'rec-1',
  ts: NOON_26,
  durationMs: 120,
  game: 'poe2',
  kind: 'fetch',
  identity: 'identity-1',
  priority: 'click',
  origin: 'test',
  league: LEAGUE,
  queryId: QUERY,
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
  bodyBytes: body === null ? 0 : Buffer.byteLength(body, 'utf8'),
  outcome: 'ok',
  ...extra,
});

type Harness = {
  readonly db: Database.Database;
  readonly mono: FakeMonoClock;
  readonly writer: Writer;
  readonly archive: Archive;
};

const harness = (): Harness => {
  const wall = new FakeWallClock(NOON_26);
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(wall, mono);
  const fs = new MemoryArchive(mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  let writer: Writer | null = null;
  const appender = createAppender({
    fs,
    clocks,
    logger: silent,
    onResult: (ok, detail) => writer?.noteAppend(ok, detail),
  });
  writer = createWriter({ db, appender, clocks, logger: silent });
  const reader = createReader({ fs, logger: silent });
  const archive = createArchive({ appender, reader, writer, ingest: ingestOp, clocks });
  return { db, mono, writer, archive };
};

describe('listing ingest', () => {
  it('the recorded fetch-securable.json answer appended as a fetch record writes 10 rows whose scalars equal the answer with result_index 0 to 9 and the record pointer', async () => {
    const h = harness();
    const body = recordedBody();
    const answer = answerOf(body);
    const appended = await h.archive.append(fetchRecord(body), new AbortController().signal);
    if (!appended.ok) {
      throw new Error(appended.error.detail);
    }
    await h.mono.advanceAsync(0);
    await h.writer.drain();

    const rows = createTradeStore({ readDb: h.db }).listingsOf(LEAGUE, [QUERY]);
    if (!rows.ok) {
      throw new Error(rows.error.detail);
    }
    expect(rows.value).toHaveLength(10);
    const expected = answer.result.map((entry, i) => {
      if (entry === null) {
        throw new Error('the fixture holds no null entry');
      }
      const { listing, item } = entry;
      return {
        ts: NOON_26,
        league: LEAGUE,
        listing_id: entry.id,
        query_id: QUERY,
        origin: 'test',
        price_amount: listing.price?.amount ?? null,
        price_currency: listing.price?.currency ?? null,
        price_type: listing.price?.type ?? null,
        indexed_at: listing.indexed === undefined ? null : Date.parse(listing.indexed),
        account_name: listing.account?.name ?? null,
        seller_online: 0,
        base_type: item.baseType ?? null,
        name: item.name ?? null,
        type_line: item.typeLine ?? null,
        rarity: item.rarity ?? null,
        frame_type: item['frameType'],
        ilvl: item.ilvl ?? null,
        identified: item.identified === true ? 1 : 0,
        archive_file: appended.value.file,
        archive_offset: appended.value.offset,
        archive_length: appended.value.length,
        result_index: i,
      };
    });
    // toMatchObject: the same length, each row holding every expected scalar (flags, mod_lines: extract tests).
    expect(rows.value).toMatchObject(expected);
    const line = await h.archive.read(appended.value);
    expect(line.ok && line.value === JSON.stringify(fetchRecord(body))).toBe(true);
  });

  it('a fetch with another outcome or status, another kind, or a null league gives no op, null entries no row', () => {
    const body = recordedBody();
    expect(ingestOp(fetchRecord(body, { outcome: 'timeout' }), REF)).toStrictEqual([]);
    expect(ingestOp(fetchRecord(body, { status: 429 }), REF)).toStrictEqual([]);
    expect(ingestOp(fetchRecord(body, { kind: 'search' }), REF)).toStrictEqual([]);
    expect(ingestOp(fetchRecord(body, { league: null }), REF)).toStrictEqual([]);
    expect(ingestOp(fetchRecord('not json'), REF)).toStrictEqual([]);
    expect(ingestOp(fetchRecord('{"result":[null]}'), REF)).toStrictEqual([]);
    expect(ingestOp(fetchRecord('{"result":[null,{"id":"x1"}]}'), REF)[0]?.row).toEqual({
      table: 'listing_snapshots',
      archive_file: REF.file,
      archive_offset: REF.offset,
      archive_length: REF.length,
      rows: 1,
    });
  });

  it('a shop-watch-poe2 fetch record gives two ops, listing_snapshots then my_listing_asks, and an overlay fetch one', () => {
    const body = recordedBody();
    const shop = ingestOp(fetchRecord(body, { origin: 'shop-watch-poe2' }), REF);
    expect(shop.map((op) => op.kind)).toStrictEqual(['listing_snapshots', 'my_listing_asks']);
    expect(shop[1]?.row).toMatchObject({
      table: 'my_listing_asks',
      archive_file: REF.file,
      rows: 10,
    });
    const overlay = ingestOp(fetchRecord(body, { origin: 'overlay' }), REF);
    expect(overlay.map((op) => op.kind)).toStrictEqual(['listing_snapshots']);
  });
});
