// @layer unit. S5 R8, R20, AC17: a stuck fsync times the append out at 5000 ms, writable false, and no listing row points at the line.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { LeagueIdSchema, QueryIdSchema } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import type { StoreLogger } from '../deps.ts';
import { ingestOp } from '../trade/ingest.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { createAppender } from './appender.ts';
import { createArchive, type Archive, type ArchiveDeps } from './facade.ts';
import { createReader } from './reader.ts';
import type { ArchiveAnswer, TradeArchiveRecord } from './types.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const BODY = JSON.stringify({ result: [{ id: 'abc1', listing: {}, item: {} }, null] });
const MICROTASK_TRIES = 200;
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const record = (kind: TradeArchiveRecord['kind']): TradeArchiveRecord => ({
  v: 1,
  id: `rec-${kind}`,
  ts: NOON_26,
  durationMs: 50,
  game: 'poe2',
  kind,
  identity: 'identity-1',
  priority: 'click',
  origin: 'test',
  league: LEAGUE,
  queryId: QueryIdSchema.parse('q-1'),
  parentId: null,
  chunk: null,
  method: 'GET',
  url: 'https://example.invalid/api/trade2/x',
  requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
  requestBody: null,
  status: 200,
  responseHeaders: {},
  body: BODY,
  bodyBase64: null,
  bodyBytes: Buffer.byteLength(BODY, 'utf8'),
  outcome: 'ok',
});

const answer = {
  v: 1,
  id: 'ninja-1',
  ts: NOON_26,
  durationMs: 10,
  game: 'poe2',
  origin: 'ninja',
  method: 'GET',
  url: 'https://example.invalid/ninja',
  status: 200,
  responseHeaders: {},
  body: '{}',
  bodyBase64: null,
  bodyBytes: 2,
  outcome: 'ok',
} as const satisfies ArchiveAnswer;

const never = (): AbortSignal => new AbortController().signal;

const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < MICROTASK_TRIES && !done(); i += 1) {
    await Promise.resolve();
  }
  expect(done()).toBe(true);
};

const listingRows = (db: Database.Database): unknown =>
  db.prepare('SELECT COUNT(*) AS n FROM listing_snapshots').get();

type Harness = {
  readonly db: Database.Database;
  readonly fs: MemoryArchive;
  readonly mono: FakeMonoClock;
  readonly writer: Writer;
  readonly archive: Archive;
};

const harness = (writable?: ArchiveDeps['writable']): Harness => {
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
  const deps = { appender, reader, writer, ingest: ingestOp, clocks };
  const archive = createArchive(writable === undefined ? deps : { ...deps, writable });
  return { db, fs, mono, writer, archive };
};

describe('archive facade', () => {
  it('a fake fsync that never returns fails the append with timeout after 5000 ms of fake monotonic time, writable is false and no listing row exists for the record', async () => {
    const h = harness();
    h.fs.inject.fsyncDelay(Number.POSITIVE_INFINITY);
    let settled = false;
    const appending = h.archive.append(record('fetch'), never()).finally(() => {
      settled = true;
    });
    await until(() => h.fs.counts().fsyncs > 0);
    await h.mono.advanceAsync(4999);
    expect(settled).toBe(false);
    await h.mono.advanceAsync(1);
    const result = await appending;

    expect(result.ok ? 'ok' : result.error.cause).toBe('timeout');
    expect(await h.archive.writable(never())).toBe(false);
    await h.mono.advanceAsync(0);
    await h.writer.drain();
    expect(h.writer.state().queued).toBe(0);
    expect(listingRows(h.db)).toEqual({ n: 0 });
  });

  it('a fetch line resolves before its row commits, and each record kind and an answer land in their streams', async () => {
    const h = harness();
    const fetched = await h.archive.append(record('fetch'), never());
    expect(listingRows(h.db)).toEqual({ n: 0 });
    await h.mono.advanceAsync(0);
    await h.writer.drain();
    expect(listingRows(h.db)).toEqual({ n: 1 });

    const files = await Promise.all(
      (['search', 'exchange', 'leagues', 'trade-data'] as const).map(async (kind) => {
        const appended = await h.archive.append(record(kind), never());
        return appended.ok ? appended.value.file : appended.error.cause;
      }),
    );
    const ninja = await h.archive.appendAnswer('ninja', answer, never());
    expect([
      fetched.ok ? fetched.value.file : '',
      ...files,
      ninja.ok ? ninja.value.file : '',
    ]).toEqual([
      'trade2-fetch/2026-10-26.jsonl',
      'trade2-search/2026-10-26.jsonl',
      'trade2-exchange/2026-10-26.jsonl',
      'trade2-leagues/2026-10-26.jsonl',
      'trade2-data/2026-10-26.jsonl',
      'ninja/2026-10-26.jsonl',
    ]);
    await h.mono.advanceAsync(0);
    await h.writer.drain();
    expect(listingRows(h.db)).toEqual({ n: 1 });
    const line = ninja.ok ? await h.archive.read(ninja.value) : null;
    expect(line?.ok === true ? line.value : null).toBe(JSON.stringify(answer));
  });

  it('a history record appends to stream trade2-history and submits no ingest op', async () => {
    const h = harness();
    const appended = await h.archive.append(record('history'), never());
    expect(appended.ok ? appended.value.file : appended.error.cause).toBe(
      'trade2-history/2026-10-26.jsonl',
    );
    expect(ingestOp(record('history'), { file: 'f', offset: 0, length: 1 })).toEqual([]);
    await h.mono.advanceAsync(0);
    await h.writer.drain();
    expect(listingRows(h.db)).toEqual({ n: 0 });
  });

  it('writable answers the attached check when one is given, else the writer state', async () => {
    expect(await harness().archive.writable(never())).toBe(true);
    const seen: AbortSignal[] = [];
    const signal = never();
    const attached = harness(async (s) => {
      seen.push(s);
      return Promise.resolve(false);
    });
    expect(await attached.archive.writable(signal)).toBe(false);
    expect(seen).toEqual([signal]);
  });
});
