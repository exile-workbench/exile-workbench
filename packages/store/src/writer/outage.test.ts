// @layer unit. S5 R13, R20, R24: a retryable failure keeps the ops queued and writable false, retried after 30000 ms of monotonic time, the queue bound.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender, type Appender } from '../archive/appender.ts';
import { createReader } from '../archive/reader.ts';
import type { StoreLogger } from '../deps.ts';
import type { SqlOp } from './ops.ts';
import { RETRY_MS } from './outage.ts';
import { createWriter, type WriteResult, type Writer } from './writer.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const TWO_HOURS_MS = 7_200_000;
const STREAM = 'trade2-fetch';
const FETCH_FILE = 'trade2-fetch/2026-10-26.jsonl';
const REJECTED_FILE = 'store-rejected/2026-10-26.jsonl';
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const INSERT_CHECK = `INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, searches, fetches)
  VALUES (@ts, 'run', 'test', @item_hash, 'item', 0, 0)`;

const insertCheck = (hash: string, extra: Partial<SqlOp> = {}): SqlOp => {
  const row = { ts: NOON_26, item_hash: hash };
  return {
    kind: 'price.check',
    bytes: 100,
    row,
    run: (db) => {
      db.prepare(INSERT_CHECK).run(row);
    },
    ...extra,
  };
};

type Harness = {
  readonly db: Database.Database;
  readonly wall: FakeWallClock;
  readonly mono: FakeMonoClock;
  readonly fs: MemoryArchive;
  readonly appender: Appender;
  readonly writer: Writer;
  /** Batch attempts the fake database saw. */
  readonly attempts: () => number;
};

/** `failing(n)` is the fake database: true makes batch attempt `n` (from 1) fail with SQLITE_FULL. */
const harness = (failing: (attempt: number) => boolean): Harness => {
  const wall = new FakeWallClock(NOON_26);
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(wall, mono);
  const fs = new MemoryArchive(mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  let attempts = 0;
  let writer: Writer | null = null;
  const appender = createAppender({
    fs,
    clocks,
    logger: silent,
    onResult: (ok, detail) => writer?.noteAppend(ok, detail),
  });
  const fault = (): string | null => {
    attempts += 1;
    return failing(attempts) ? 'SQLITE_FULL' : null;
  };
  writer = createWriter({ db, appender, clocks, logger: silent, fault });
  return { db, wall, mono, fs, appender, writer, attempts: () => attempts };
};

const hashes = (db: Database.Database): string[] =>
  db
    .prepare('SELECT item_hash FROM price_checks ORDER BY id')
    .pluck()
    .all()
    .map((value) => String(value));

const never = (): AbortSignal => new AbortController().signal;
const line = (id: string): string => JSON.stringify({ v: 1, id });

const sizes = (fs: MemoryArchive): Record<string, number | undefined> => ({
  [FETCH_FILE]: fs.bytesOf(FETCH_FILE)?.length,
  [REJECTED_FILE]: fs.bytesOf(REJECTED_FILE)?.length,
});

/** Tracks which submit calls have settled. */
const track = (results: readonly Promise<WriteResult>[]): (() => number) => {
  let settled = 0;
  for (const result of results) {
    result.then(
      () => {
        settled += 1;
      },
      () => undefined,
    );
  }
  return () => settled;
};

describe('writer outage', () => {
  it('SQLITE_FULL for 3 attempts keeps every op queued with each archive file size unchanged and the 4th attempt commits every op once', async () => {
    const h = harness((attempt) => attempt <= 3);
    expect((await h.appender.append(STREAM, line('a'), never())).ok).toBe(true);
    const before = sizes(h.fs);
    const results = Array.from({ length: 5 }, async (_, i) =>
      h.writer.submit(insertCheck(`h${String(i)}`)),
    );
    const settled = track(results);

    await h.mono.advanceAsync(0);
    await flush(200);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect(h.attempts()).toBe(attempt);
      expect(h.writer.state()).toMatchObject({ writable: false, queued: 5 });
      expect(h.writer.state().lastWriteError).toContain('SQLITE_FULL');
      expect(sizes(h.fs)).toEqual(before);
      expect(hashes(h.db)).toEqual([]);
      expect(settled()).toBe(0);
      await h.mono.advanceAsync(RETRY_MS);
      await flush(200);
    }

    expect(h.attempts()).toBe(4);
    expect(await Promise.all(results)).toEqual(Array.from({ length: 5 }, () => ({ ok: true })));
    expect(hashes(h.db)).toEqual(['h0', 'h1', 'h2', 'h3', 'h4']);
    expect(sizes(h.fs)).toEqual(before);
    expect(h.writer.state()).toMatchObject({ writable: true, queued: 0, refusedOps: 0 });
  });

  it('ENOSPC, a partial write then success keeps writable false until the batch retried after 30000 ms of fake monotonic time commits and every line reads except the cut fragment', async () => {
    const h = harness((attempt) => attempt === 1);
    expect((await h.appender.append(STREAM, line('a'), never())).ok).toBe(true);
    const result = h.writer.submit(insertCheck('x'));
    await h.mono.advanceAsync(0);
    await flush(200);
    expect(h.writer.state().writable).toBe(false);

    h.fs.inject.enospc(1);
    h.fs.inject.partialWrite(10, 'ENOSPC');
    const appended = [];
    for (const id of ['b', 'c', 'd']) {
      const answer = await h.appender.append(STREAM, line(id), never());
      appended.push(answer.ok ? 'ok' : answer.error.cause);
      expect(h.writer.state().writable).toBe(false);
    }
    expect(appended).toEqual(['full', 'full', 'ok']);

    await h.mono.advanceAsync(RETRY_MS - 1);
    await flush(200);
    expect(h.writer.state().writable).toBe(false);
    expect(hashes(h.db)).toEqual([]);
    await h.mono.advanceAsync(1);
    await flush(200);

    expect(await result).toEqual({ ok: true });
    expect(hashes(h.db)).toEqual(['x']);
    expect(h.writer.state().writable).toBe(true);
    const reader = createReader({ fs: h.fs, logger: silent });
    const scanned = await reader.scan(FETCH_FILE);
    expect(scanned.ok ? scanned.value.map((read) => read.text) : scanned.error).toEqual([
      line('a'),
      line('d'),
    ]);
    expect(reader.unreadableLines()).toBe(1);
  });

  it('op 2001 behind a failing disk rejects store.queue_full and rejected is 1', async () => {
    const h = harness(() => true);
    const results = Array.from({ length: 2000 }, async (_, i) =>
      h.writer.submit(insertCheck(`h${String(i)}`)),
    );
    await h.mono.advanceAsync(0);
    await flush(200);
    expect(h.writer.state()).toMatchObject({ writable: false, queued: 2000, rejected: 0 });

    const last = await h.writer.submit(insertCheck('h2000'));

    expect(last).toMatchObject({ ok: false, error: { code: 'store.queue_full' } });
    expect(h.writer.state()).toMatchObject({ queued: 2000, rejected: 1 });
    expect(track(results)()).toBe(0);
  });

  it('64 MB of queued bytes rejects the next op with store.queue_full', async () => {
    const h = harness(() => true);
    const big = h.writer.submit(insertCheck('big', { bytes: 67_108_864 }));

    const next = await h.writer.submit(insertCheck('small', { bytes: 1 }));

    expect(next).toMatchObject({ ok: false, error: { code: 'store.queue_full' } });
    expect(h.writer.state()).toMatchObject({ queued: 1, rejected: 1 });
    expect(track([big])()).toBe(0);
  });

  it('a wall clock jump back of 2 h during the retry wait still fires the retry after 30000 ms of monotonic time', async () => {
    const h = harness((attempt) => attempt === 1);
    const result = h.writer.submit(insertCheck('x'));
    await h.mono.advanceAsync(0);
    await flush(200);
    expect(h.attempts()).toBe(1);

    h.wall.advance(-TWO_HOURS_MS);
    await h.mono.advanceAsync(RETRY_MS - 1);
    await flush(200);
    expect(h.attempts()).toBe(1);
    await h.mono.advanceAsync(1);
    await flush(200);

    expect(h.attempts()).toBe(2);
    expect(await result).toEqual({ ok: true });
    expect(h.writer.state().writable).toBe(true);
  });

  it('an op with onFirstFailure settles Err at the first failed attempt, its callback runs once and its row commits later', async () => {
    const h = harness((attempt) => attempt <= 2);
    const calls: unknown[] = [];
    const op = insertCheck('ask', {
      onFirstFailure: (error) => {
        calls.push(error);
        throw new Error('a caller callback that throws');
      },
    });
    const result = h.writer.submit(op);
    const plain = h.writer.submit(insertCheck('plain'));

    await h.mono.advanceAsync(0);
    await flush(200);
    expect(await result).toMatchObject({ ok: false, error: { code: 'store.write' } });
    expect(h.writer.state().queued).toBe(2);
    for (let retry = 1; retry <= 2; retry += 1) {
      await h.mono.advanceAsync(RETRY_MS);
      await flush(200);
    }

    expect(calls).toHaveLength(1);
    expect(await plain).toEqual({ ok: true });
    expect(hashes(h.db)).toEqual(['ask', 'plain']);
  });

  it('retryNow runs the waiting batch at once and a durable op failing with a retryable error rejects at once and never joins the retry', async () => {
    const h = harness((attempt) => attempt <= 2);
    const queued = h.writer.submit(insertCheck('q'));
    await h.mono.advanceAsync(0);
    await flush(200);
    expect(h.attempts()).toBe(1);

    const durable = await h.writer.submitDurable(insertCheck('durable'));
    expect(durable).toMatchObject({ ok: false, error: { code: 'store.write' } });
    expect(h.attempts()).toBe(2);
    expect(h.writer.state()).toMatchObject({ writable: false, queued: 1 });
    expect(h.writer.state().lastWriteError).toContain('SQLITE_FULL');
    // Only the queued batch's retry timer: the durable arms none.
    expect(h.mono.pending()).toBe(1);

    await h.writer.retryNow();
    expect(h.attempts()).toBe(3);
    expect(await queued).toEqual({ ok: true });
    expect(hashes(h.db)).toEqual(['q']);
    expect(h.mono.pending()).toBe(0);
    expect(h.writer.state().writable).toBe(true);
  });

  it('a durable op failing alone with a retryable error sets writable false with its error, arms no retry, and the next commit clears it', async () => {
    const h = harness((attempt) => attempt === 1);

    const durable = await h.writer.submitDurable(insertCheck('durable'));

    expect(durable).toMatchObject({ ok: false, error: { code: 'store.write' } });
    expect(h.writer.state()).toMatchObject({ writable: false, queued: 0 });
    expect(h.writer.state().lastWriteError).toContain('SQLITE_FULL');
    expect(h.mono.pending()).toBe(0);
    await h.mono.advanceAsync(RETRY_MS);
    await flush(200);
    expect(h.attempts()).toBe(1);
    expect(h.writer.state().writable).toBe(false);

    // The durable's loop ended at its (fake) hop, so the next op starts its own batch on the next macrotask (R6).
    const next = h.writer.submit(insertCheck('next'));
    await h.mono.advanceAsync(0);
    expect(await next).toEqual({ ok: true });
    expect(hashes(h.db)).toEqual(['next']);
    expect(h.writer.state().writable).toBe(true);
  });

  it("R21's retryNow after a lone durable failure runs no transaction and leaves writable false, only the passed writable check clears it", async () => {
    const h = harness((attempt) => attempt === 1);
    await h.writer.submitDurable(insertCheck('durable'));
    expect(h.writer.state().writable).toBe(false);

    await h.writer.retryNow();
    expect(h.attempts()).toBe(1);
    expect(h.writer.state().writable).toBe(false);

    h.writer.writableChecked();
    expect(h.writer.state().writable).toBe(true);
    expect(hashes(h.db)).toEqual([]);
  });

  it('a passed writable check leaves a failing batch failing: only its commit clears it', async () => {
    const h = harness((attempt) => attempt === 1);
    const queued = h.writer.submit(insertCheck('q'));
    await h.mono.advanceAsync(0);
    await flush(200);
    expect(h.writer.state()).toMatchObject({ writable: false, queued: 1 });

    h.writer.writableChecked();
    expect(h.writer.state().writable).toBe(false);

    await h.writer.retryNow();
    expect(await queued).toEqual({ ok: true });
    expect(h.writer.state().writable).toBe(true);
  });
});
