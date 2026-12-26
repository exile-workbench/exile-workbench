// @layer unit. S5 R18, AC38, failure matrix: close drains what was submitted right before it, and gives up the meta puts an outage holds instead of waiting for them.
import { describe, expect, it, vi } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../testing/fake-clocks.ts';
import { MemoryArchive } from '../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../testing/migrated-db.ts';
import { createAppender } from './archive/appender.ts';
import { createClose } from './close.ts';
import type { StoreLogger } from './deps.ts';
import { createMeta } from './meta/meta.ts';
import { wrapReadConnection } from './read-conn.ts';
import { markCleanShutdown } from './store-game.ts';
import type { SqlOp } from './writer/ops.ts';
import { createWriter, type Writer, type WriteResult } from './writer/writer.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const RETRY_STEP_MS = 30_000;
const PUMPS = 20;
const OPS = 20;

const INSERT_CHECK = `INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, searches, fetches)
  VALUES (@ts, 'run', 'test', @item_hash, 'item', 0, 0)`;

const insertCheck = (hash: string): SqlOp => {
  const row = { ts: NOON_26, item_hash: hash };
  return {
    kind: 'price.check',
    bytes: 100,
    row,
    run: (db) => {
      db.prepare(INSERT_CHECK).run(row);
    },
  };
};

/** The R18 parts over one memory database, `fault` the fake database's answer to every batch attempt. */
const harness = (fault: () => string | null) => {
  const errors: { obj: object; msg: string }[] = [];
  const logger: StoreLogger = {
    info: () => undefined,
    warn: () => undefined,
    error: (obj, msg) => errors.push({ obj, msg }),
  };
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOON_26), mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  const late: { writer: Writer | null } = { writer: null };
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger,
    onResult: (ok, detail) => late.writer?.noteAppend(ok, detail),
  });
  const writer = createWriter({ db, appender, clocks, logger, fault });
  late.writer = writer;
  const meta = createMeta({ db, reader: db, writer, closeWriter: writer, clocks, logger });
  const close = createClose({
    refuse: () => {
      meta.beginClose();
    },
    stopReads: async () => Promise.resolve(),
    stopTail: () => undefined,
    appendsSettled: async () => Promise.resolve(),
    writer,
    meta,
    markClean: async () => markCleanShutdown(meta),
    health: { refreshBytes: async () => Promise.resolve(), close: () => undefined },
    quickCheck: null,
    appender,
    db,
    readConn: wrapReadConnection(db, clocks, logger),
    clocks,
    logger,
  });
  /** Calls close and moves fake time in 30000 ms steps until it resolves or 600 s passed. */
  const closeWithin600s = async (): Promise<boolean> => {
    const state = { done: false };
    const closing = close().then(() => {
      state.done = true;
    });
    // As in the daemon, close's own steps run before the writer's zero-delay start fires.
    await flush(300);
    for (let i = 0; i < PUMPS && !state.done; i += 1) {
      await mono.advanceAsync(RETRY_STEP_MS);
      await flush(300);
    }
    if (state.done) {
      await closing;
    }
    return state.done;
  };
  return { db, mono, writer, meta, errors, close, closeWithin600s };
};

describe('store close flush', () => {
  it('ops and a put submitted right before close with no fault are all in the file when close closes it', async () => {
    const h = harness(() => null);
    const atClose: { rows: unknown; put: unknown; clean: unknown }[] = [];
    vi.spyOn(h.db, 'close').mockImplementation(() => {
      const value = h.db.prepare('SELECT value FROM meta WHERE key = ?').pluck();
      atClose.push({
        rows: h.db.prepare('SELECT count(*) FROM price_checks').pluck().get(),
        put: value.get('bank_snapshot:k'),
        clean: value.get('store_clean_shutdown'),
      });
      return h.db;
    });
    const submitted: Promise<WriteResult>[] = Array.from({ length: OPS }, async (_, n) =>
      h.writer.submit(insertCheck(`h${String(n)}`)),
    );
    h.meta.put('bank_snapshot:k', 'v');

    expect(await h.closeWithin600s()).toBe(true);

    expect((await Promise.all(submitted)).every((result) => result.ok)).toBe(true);
    expect(atClose).toEqual([{ rows: OPS, put: 'v', clean: '1' }]);
    expect(h.errors).toEqual([]);
  });

  it('during an outage that fails every attempt with a put pending close resolves, counts the put failed and logs the keys lost', async () => {
    const h = harness(() => 'SQLITE_FULL');
    h.meta.put('bank_snapshot:k', 'v');
    h.meta.put('store_other', 'w');
    await h.mono.advanceAsync(0);
    await flush(300);
    expect(h.writer.state()).toMatchObject({ writable: false, queued: 2 });

    expect(await h.closeWithin600s()).toBe(true);

    expect(h.meta.counters()).toMatchObject({ stored: 0, failed: 1 });
    expect(h.errors).toContainEqual({
      obj: { keys: 2 },
      msg: 'store close: meta puts lost with the process',
    });
  });
});
