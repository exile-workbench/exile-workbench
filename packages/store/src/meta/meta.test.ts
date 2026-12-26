// @layer module. S5 R17, R20, R27: meta get, coalesced put, putDurable ahead of the queue, bank_snapshot counters.
import type Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { realMacrotask } from '../../testing/real-macrotask.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import type { SqlOp } from '../writer/ops.ts';
import { createWriter, type Writer } from '../writer/writer.ts';
import { createMeta, metaUpsert, MetaWriteError, type Meta } from './meta.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const checkCount = (db: Database.Database): number =>
  Number(db.prepare('SELECT count(*) FROM price_checks').pluck().get());

type Harness = {
  readonly db: Database.Database;
  readonly mono: FakeMonoClock;
  readonly writer: Writer;
  readonly meta: Meta;
  /** How many times the meta upsert was prepared, one per write attempt. */
  readonly metaWrites: () => number;
  /** Each meta upsert's monotonic time and price_checks row count, taken inside its transaction. */
  readonly metaWriteLog: readonly { readonly monoMs: number; readonly checks: number }[];
};

const harness = (fault?: (attempt: number) => string | null): Harness => {
  const mono = new FakeMonoClock();
  const clocks = {
    ...fakeStoreClocks(new FakeWallClock(NOON_26), mono),
    yieldMacrotask: realMacrotask,
  };
  const db = migratedMemoryDb(M1_FOLDERS);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({
    db,
    appender,
    clocks,
    logger: silent,
    ...(fault === undefined ? {} : { fault }),
  });
  let writes = 0;
  const metaWriteLog: { monoMs: number; checks: number }[] = [];
  const prepare = db.prepare.bind(db);
  vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
    if (sql.startsWith('insert into "meta"')) {
      writes += 1;
      metaWriteLog.push({ monoMs: mono.monoMs(), checks: checkCount(db) });
    }
    return prepare(sql);
  });
  const meta = createMeta({ db, reader: db, writer, clocks, logger: silent });
  return { db, mono, writer, meta, metaWrites: () => writes, metaWriteLog };
};

/** Runs the writer's zero-delay starts until `done` settles. */
/** Lets the writer run what is due now: its batch start (fake clock) and its hop after a durable op (a real macrotask). */
const settleWriter = async (h: Harness): Promise<void> => {
  for (let i = 0; i < 3; i += 1) {
    await h.mono.advanceAsync(0);
    await realMacrotask();
  }
};

const pump = async (h: Harness, done: Promise<unknown>): Promise<void> => {
  const state = { finished: false };
  const finish = (): void => {
    state.finished = true;
  };
  done.then(finish, finish);
  for (let i = 0; i < 200 && !state.finished; i += 1) {
    await h.mono.advanceAsync(0);
    await h.writer.drain();
  }
  await done;
};

/** A SQLITE_CONSTRAINT_TRIGGER on every meta insert whose key starts with `prefix`. */
const refuseKeys = (db: Database.Database, prefix: string): void => {
  db.exec(`CREATE TRIGGER refuse_meta BEFORE INSERT ON meta WHEN NEW.key LIKE '${prefix}%'
    BEGIN SELECT RAISE(ABORT, 'refused by test'); END`);
};

const INSERT_CHECK = `INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, searches, fetches)
  VALUES (@ts, 'run', 'test', @item_hash, 'item', 0, 0)`;

const insertCheck = (hash: string, onRun: () => void = () => undefined): SqlOp => {
  const row = { ts: NOON_26, item_hash: hash };
  return {
    kind: 'price.check',
    bytes: 100,
    row,
    run: (db) => {
      onRun();
      db.prepare(INSERT_CHECK).run(row);
    },
  };
};

describe('meta', () => {
  it("metaUpsert inside another op's transaction writes the key and a get reads it after the commit", async () => {
    const h = harness();
    const op: SqlOp = {
      kind: 'test',
      bytes: 64,
      row: {},
      run: (db) => {
        metaUpsert(db, { key: 'export_pg:t', value: '{"v":1}' }, NOON_26);
        metaUpsert(db, { key: 'export_pg:t', value: '{"v":2}' }, NOON_26 + 1);
      },
    };
    expect(h.meta.get('export_pg:t')).toStrictEqual({ ok: true, value: null });
    const done = h.writer.submit(op);
    await pump(h, done);
    expect((await done).ok).toBe(true);
    expect(h.meta.get('export_pg:t')).toStrictEqual({ ok: true, value: '{"v":2}' });
  });

  it('putDurable resolves after its commit and a reader sees the value, and a failed write rejects once with no second attempt', async () => {
    const h = harness();
    await h.meta.putDurable('bank_snapshot:a', 'v1');
    expect(h.meta.get('bank_snapshot:a')).toEqual({ ok: true, value: 'v1' });
    await h.meta.putDurable('bank_snapshot:a', 'v2');
    expect(h.meta.get('bank_snapshot:a')).toEqual({ ok: true, value: 'v2' });
    expect(h.meta.counters()).toEqual({ stored: 2, failed: 0, lastError: null });

    refuseKeys(h.db, 'bank_snapshot:');
    const before = h.metaWrites();
    const failed = h.meta.putDurable('bank_snapshot:a', 'v3');
    await expect(failed).rejects.toBeInstanceOf(MetaWriteError);
    await expect(failed).rejects.toThrow(/refused by test/u);
    await h.mono.advanceAsync(60_000);
    await h.writer.drain();
    expect(h.metaWrites() - before).toBe(1);
    expect(h.meta.get('bank_snapshot:a')).toEqual({ ok: true, value: 'v2' });
    expect(h.writer.state().queued).toBe(0);
  });

  it('1000 puts of one key during one slow write cause at most 2 writes and store the last value', async () => {
    const h = harness();
    h.meta.put('bank_snapshot:a', 'v0');
    // The slow op runs after the meta op in the same batch and hands 999 newer values while its transaction is open.
    const slow = h.writer.submit(
      insertCheck('slow', () => {
        for (let i = 1; i < 1000; i += 1) {
          h.meta.put('bank_snapshot:a', `v${String(i)}`);
        }
      }),
    );
    await pump(h, slow);
    await pump(h, h.meta.closeFlush());

    expect(h.metaWrites()).toBeLessThanOrEqual(2);
    expect(h.meta.get('bank_snapshot:a')).toEqual({ ok: true, value: 'v999' });
    expect(h.meta.counters().failed).toBe(0);
  });

  it('once close began every put is dropped and counted, a pending key included, and the flush writes the value handed before close', async () => {
    const h = harness();
    h.meta.put('bank_snapshot:k', 'before-close');
    h.meta.beginClose();
    h.meta.put('bank_snapshot:k', 'after-close');
    h.meta.put('bank_snapshot:z', 'after-close');
    await pump(h, h.meta.closeFlush());

    expect(h.meta.get('bank_snapshot:k')).toEqual({ ok: true, value: 'before-close' });
    expect(h.meta.get('bank_snapshot:z')).toEqual({ ok: true, value: null });
    expect(h.meta.counters()).toEqual({
      stored: 1,
      failed: 2,
      lastError: 'meta put after close dropped',
    });
  });

  it('a failed bank_snapshot write and a failed bank_incidents write raise health meta failed by 1', async () => {
    const h = harness();
    refuseKeys(h.db, 'bank_');
    h.meta.put('bank_snapshot:x', 'a');
    h.meta.put('bank_incidents:x', 'b');
    h.meta.put('store_other', 'c');
    await pump(h, h.meta.closeFlush());

    // Each refused key is written twice: the first attempt and its one retry (R17).
    expect(h.metaWrites()).toBe(5);
    const counters = h.meta.counters();
    expect(counters.failed).toBe(1);
    expect(counters.stored).toBe(0);
    expect(counters.lastError).toMatch(/refused by test/u);
    expect(h.meta.get('store_other')).toEqual({ ok: true, value: 'c' });
  });

  it('get returns Err on a read error and null for a missing key', () => {
    const h = harness();
    expect(h.meta.get('bank_snapshot:missing')).toEqual({ ok: true, value: null });

    const broken = migratedMemoryDb(M1_FOLDERS);
    broken.close();
    const meta = createMeta({
      db: h.db,
      reader: broken,
      writer: h.writer,
      clocks: fakeStoreClocks(new FakeWallClock(NOON_26), h.mono),
      logger: silent,
    });
    const read = meta.get('bank_snapshot:a');
    expect(read.ok).toBe(false);
    expect(read).toMatchObject({ error: { code: 'store.read' } });
  });

  it('a putDurable queued behind a 500-op batch resolves before any waiting op commits within 60 ms of fake batch time and a SQLITE_BUSY rejects at once and is not in the retry queue', async () => {
    // Fake batch time: each queued op takes 0.1 ms of monotonic time, so a 500-op batch takes 50 ms.
    const ok = harness();
    let queuedAt = -1;
    let durable: Promise<void> | null = null;
    let checksAtResume = -1;
    const okDone = Array.from({ length: 1000 }, async (_, i) =>
      ok.writer.submit(
        insertCheck(`h${String(i)}`, () => {
          if (i === 0) {
            queuedAt = ok.mono.monoMs();
            durable = ok.meta.putDurable('bank_snapshot:a', 'v1').then(() => {
              checksAtResume = checkCount(ok.db);
            });
          }
          ok.mono.advance(0.1);
        }),
      ),
    );
    await ok.mono.advanceAsync(0);
    expect(durable).not.toBeNull();
    await expect(durable).resolves.toBeUndefined();
    // The caller resumes before any waiting op commits: only the running batch's 500 rows exist.
    expect(checksAtResume).toBe(500);
    // Its own transaction runs right after the running batch committed and before any waiting op.
    expect(ok.metaWriteLog).toHaveLength(1);
    const [own] = ok.metaWriteLog;
    expect(own?.checks).toBe(500);
    expect((own?.monoMs ?? Number.POSITIVE_INFINITY) - queuedAt).toBeLessThanOrEqual(60);
    expect(ok.meta.get('bank_snapshot:a')).toEqual({ ok: true, value: 'v1' });
    await pump(ok, Promise.all(okDone));
    expect(checkCount(ok.db)).toBe(1000);

    // SQLITE_BUSY on the durable's own transaction and on the next batch.
    let busyShots = 0;
    const busy = harness(() => {
      if (busyShots === 0) {
        return null;
      }
      busyShots -= 1;
      return 'SQLITE_BUSY';
    });
    let failing: Promise<void> | null = null;
    let rejectedBeforeRetry = false;
    const busyDone = Array.from({ length: 1000 }, async (_, i) =>
      busy.writer.submit(
        insertCheck(`b${String(i)}`, () => {
          if (i === 0) {
            busyShots = 2;
            failing = busy.meta.putDurable('bank_snapshot:a', 'v1');
            failing.catch(() => {
              rejectedBeforeRetry = busy.mono.monoMs() < 30_000;
            });
          }
        }),
      ),
    );
    await busy.mono.advanceAsync(0);
    expect(failing).not.toBeNull();
    await expect(failing).rejects.toThrow(/SQLITE_BUSY/u);
    expect(rejectedBeforeRetry).toBe(true);
    await settleWriter(busy);
    expect(busy.writer.state()).toMatchObject({ writable: false, queued: 500 });
    expect(checkCount(busy.db)).toBe(500);

    await busy.mono.advanceAsync(30_000);
    await pump(busy, Promise.all(busyDone));
    expect(checkCount(busy.db)).toBe(1000);
    expect(busy.meta.get('bank_snapshot:a')).toEqual({ ok: true, value: null });
    expect(busy.metaWrites()).toBe(0);
    expect(busy.meta.counters()).toMatchObject({ stored: 0, failed: 1 });
  });
});
