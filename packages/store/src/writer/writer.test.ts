// @layer unit. S5 R6, R19, R20: batches of at most 500 on the next macrotask, each op resolved after its commit, durable ops ahead of the queue, halt.
import type Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreClocks, StoreLogger } from '../deps.ts';
import type { SqlOp } from './ops.ts';
import { createWriter, type WriteResult, type Writer } from './writer.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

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

type Harness = {
  readonly db: Database.Database;
  readonly mono: FakeMonoClock;
  readonly writer: Writer;
};

const harness = (overrides: Partial<StoreClocks> = {}): Harness => {
  const mono = new FakeMonoClock();
  const clocks = { ...fakeStoreClocks(new FakeWallClock(NOON_26), mono), ...overrides };
  const db = migratedMemoryDb(M1_FOLDERS);
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  return { db, mono, writer: createWriter({ db, appender, clocks, logger: silent }) };
};

const hashes = (db: Database.Database): string[] =>
  db
    .prepare('SELECT item_hash FROM price_checks ORDER BY id')
    .pluck()
    .all()
    .map((value) => String(value));

/** Counts the ops run inside each transaction, recorded at its COMMIT. */
const commitLog = (
  db: Database.Database,
): { readonly sizes: number[]; readonly ran: () => void } => {
  const sizes: number[] = [];
  let ran = 0;
  const exec = db.exec.bind(db);
  vi.spyOn(db, 'exec').mockImplementation((sql: string) => {
    if (sql === 'BEGIN IMMEDIATE') {
      ran = 0;
    }
    const done = exec(sql);
    if (sql === 'COMMIT') {
      sizes.push(ran);
    }
    return done;
  });
  return {
    sizes,
    ran: () => {
      ran += 1;
    },
  };
};

describe('writer', () => {
  it('1200 ops queued in one macrotask commit in 3 batches of at most 500 and none resolves before its batch commits', async () => {
    const h = harness();
    const log = commitLog(h.db);
    const batchOf: number[] = [];
    const resolvedAfter: number[] = [];
    const results = Array.from({ length: 1200 }, async (_, i) => {
      const op = insertCheck(`h${String(i)}`, () => {
        log.ran();
        batchOf[i] = log.sizes.length;
      });
      const result = await h.writer.submit(op);
      resolvedAfter[i] = log.sizes.length;
      return result;
    });

    // Nothing runs in the macrotask that queued the ops.
    expect(log.sizes).toEqual([]);
    expect(h.writer.state().queued).toBe(1200);
    await h.mono.advanceAsync(0);
    await h.writer.drain();

    expect(log.sizes).toEqual([500, 500, 200]);
    expect(await Promise.all(results)).toEqual(Array.from({ length: 1200 }, () => ({ ok: true })));
    for (let i = 0; i < 1200; i += 1) {
      expect(batchOf[i]).toBe(Math.floor(i / 500));
      expect(resolvedAfter[i]).toBeGreaterThan(batchOf[i] ?? Number.POSITIVE_INFINITY);
    }
    expect(hashes(h.db)).toHaveLength(1200);
    expect(h.writer.state()).toMatchObject({ writable: true, queued: 0, rejected: 0 });
  });

  it('a durable op submitted while a batch runs commits right after it, ahead of the waiting ops', async () => {
    const h = harness();
    const durable: Promise<WriteResult>[] = [];
    const ops = Array.from({ length: 700 }, (_, i) =>
      insertCheck(`h${String(i)}`, () => {
        if (i === 0) {
          durable.push(h.writer.submitDurable(insertCheck('durable')));
        }
      }),
    );
    const results = ops.map(async (op) => h.writer.submit(op));

    await h.mono.advanceAsync(0);
    await h.writer.drain();

    expect(durable).toHaveLength(1);
    expect(await durable[0]).toEqual({ ok: true });
    await Promise.all(results);
    const order = hashes(h.db);
    expect(order.indexOf('durable')).toBe(500);
    expect(order).toHaveLength(701);
  });

  it('after a durable op the loop takes its macrotask hop through clocks.yieldMacrotask, and the next op commits only after it (S5 AC54)', async () => {
    // Given a hop the test releases by hand
    const hops: (() => void)[] = [];
    const h = harness({
      yieldMacrotask: async () =>
        new Promise<void>((resolve) => {
          hops.push(resolve);
        }),
    });

    // When a durable op commits while another op waits
    const durable = h.writer.submitDurable(insertCheck('durable'));
    const next = h.writer.submit(insertCheck('next'));
    expect(await durable).toEqual({ ok: true });
    await h.mono.advanceAsync(0);

    // Then the loop waits on the injected hop, and the waiting op commits once it resolves
    expect(hops).toHaveLength(1);
    expect(hashes(h.db)).toEqual(['durable']);
    hops[0]?.();
    await h.writer.drain();
    expect(await next).toEqual({ ok: true });
    expect(hashes(h.db)).toEqual(['durable', 'next']);
  });

  it('halt rejects every queued and later op with its error and writable stays false', async () => {
    const h = harness();
    const corrupt = { code: 'store.corrupt', detail: 'quick_check failed' } as const;
    const queued = [h.writer.submit(insertCheck('a')), h.writer.submit(insertCheck('b'))];

    h.writer.halt(corrupt);
    await h.mono.advanceAsync(0);
    await h.writer.drain();

    expect(await Promise.all(queued)).toEqual([
      { ok: false, error: corrupt },
      { ok: false, error: corrupt },
    ]);
    expect(await h.writer.submit(insertCheck('c'))).toEqual({ ok: false, error: corrupt });
    expect(await h.writer.submitDurable(insertCheck('d'))).toEqual({ ok: false, error: corrupt });
    expect(hashes(h.db)).toEqual([]);
    expect(h.writer.state()).toMatchObject({ writable: false, queued: 0 });
  });
});
