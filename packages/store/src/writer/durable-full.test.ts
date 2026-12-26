// @layer unit. S9 R30: a putDurable runs under synchronous FULL only while store.durableFull is true, every other batch under NORMAL (AC41, AC46).
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { createBatchRunner } from './batch-runner.ts';
import type { SqlOp } from './ops.ts';
import { createWriter, type Writer, type WriterDeps } from './writer.ts';

const NOON_30 = Date.UTC(2026, 9, 30, 12, 0, 0);
const NORMAL = 1;
const FULL = 2;
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const INSERT_CHECK = `INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, searches, fetches)
  VALUES (@ts, 'run', 'test', @item_hash, 'item', 0, 0)`;

const synchronous = (db: Database.Database): unknown => db.pragma('synchronous', { simple: true });

/** An insert that records the connection's `synchronous` inside its transaction. */
const recordingOp = (
  hash: string,
  seen: unknown[],
  extra: { readonly durable?: true; readonly fail?: true } = {},
): SqlOp => {
  const row = { ts: NOON_30, item_hash: hash };
  const op: SqlOp = {
    kind: 'price.check',
    bytes: 100,
    row,
    run: (db) => {
      seen.push(synchronous(db));
      if (extra.fail === true) {
        throw new Error('op failed');
      }
      db.prepare(INSERT_CHECK).run(row);
    },
  };
  return extra.durable === true ? { ...op, durable: true } : op;
};

type Harness = {
  readonly db: Database.Database;
  readonly mono: FakeMonoClock;
  readonly writer: Writer;
};

type Hooks = Pick<WriterDeps, 'durableFull' | 'commitFault'>;

const harness = (hooks: Hooks = {}): Harness => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOON_30), mono);
  const db = migratedMemoryDb(M1_FOLDERS);
  // As open.ts leaves the writer connection.
  db.pragma('synchronous = NORMAL');
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  return { db, mono, writer: createWriter({ db, appender, clocks, logger: silent, ...hooks }) };
};

/** Queues one plain batch op, runs it and answers what it saw. */
const nextBatchSees = async (h: Harness): Promise<unknown[]> => {
  const seen: unknown[] = [];
  const result = h.writer.submit(recordingOp('next', seen));
  await h.mono.advanceAsync(0);
  await h.writer.drain();
  expect(await result).toEqual({ ok: true });
  return seen;
};

describe('durable full', () => {
  it('with durableFull true a putDurable op reads synchronous 2 inside its transaction and 1 before and after, with false 1 throughout, and a 500-op batch 1 throughout', async () => {
    const on = harness({ durableFull: () => true });
    const seen: unknown[] = [];
    expect(synchronous(on.db)).toBe(NORMAL);
    expect(await on.writer.submitDurable(recordingOp('d', seen, { durable: true }))).toEqual({
      ok: true,
    });
    expect(seen).toEqual([FULL]);
    expect(synchronous(on.db)).toBe(NORMAL);

    const batch: unknown[] = [];
    const results = Array.from({ length: 500 }, async (_, i) =>
      on.writer.submit(recordingOp(`b${String(i)}`, batch)),
    );
    await on.mono.advanceAsync(0);
    await on.writer.drain();
    expect(await Promise.all(results)).toEqual(Array.from({ length: 500 }, () => ({ ok: true })));
    expect(batch).toEqual(Array.from({ length: 500 }, () => NORMAL));
    expect(synchronous(on.db)).toBe(NORMAL);

    for (const hooks of [{ durableFull: () => false }, {}] satisfies Hooks[]) {
      const off = harness(hooks);
      const offSeen: unknown[] = [];
      expect(await off.writer.submitDurable(recordingOp('d', offSeen, { durable: true }))).toEqual({
        ok: true,
      });
      expect(offSeen).toEqual([NORMAL]);
      expect(synchronous(off.db)).toBe(NORMAL);
    }
  });

  it('with durableFull true a putDurable whose op throws or whose fake COMMIT answers SQLITE_FULL leaves synchronous 1 after the rejection and the next batch runs under 1', async () => {
    const thrown = harness({ durableFull: () => true });
    const seen: unknown[] = [];
    const failed = await thrown.writer.submitDurable(
      recordingOp('d', seen, { durable: true, fail: true }),
    );
    expect(failed.ok).toBe(false);
    expect(seen).toEqual([FULL]);
    expect(synchronous(thrown.db)).toBe(NORMAL);
    expect(await nextBatchSees(thrown)).toEqual([NORMAL]);

    const commits: number[] = [];
    const full = harness({
      durableFull: () => true,
      commitFault: (attempt) => {
        commits.push(attempt);
        return commits.length === 1 ? 'SQLITE_FULL' : null;
      },
    });
    const fullSeen: unknown[] = [];
    const refused = await full.writer.submitDurable(recordingOp('d', fullSeen, { durable: true }));
    expect(refused).toEqual({
      ok: false,
      error: { code: 'store.write', detail: 'SQLITE_FULL: fault: SQLITE_FULL' },
    });
    expect(fullSeen).toEqual([FULL]);
    expect(commits).toEqual([1]);
    expect(synchronous(full.db)).toBe(NORMAL);
    expect(full.db.prepare('SELECT count(*) FROM price_checks').pluck().get()).toBe(0);
    expect(await nextBatchSees(full)).toEqual([NORMAL]);
  });

  it('with durableFull true a putDurable that leaves the connection inside a transaction and throws rejects with its own error, never with the refused NORMAL restore', async () => {
    const mono = new FakeMonoClock();
    const clocks = fakeStoreClocks(new FakeWallClock(NOON_30), mono);
    const db = migratedMemoryDb(M1_FOLDERS);
    const appender = createAppender({
      fs: new MemoryArchive(mono),
      clocks,
      logger: silent,
      onResult: () => undefined,
    });
    const runner = createBatchRunner({
      db,
      appender,
      clocks,
      logger: silent,
      durableFull: () => true,
    });
    const op: SqlOp = {
      kind: 'price.check',
      bytes: 100,
      row: {},
      durable: true,
      run: () => {
        throw new Error('op failed');
      },
      onFirstFailure: () => {
        db.exec('BEGIN');
        throw new Error('first error');
      },
    };

    await expect(runner.run([op])).rejects.toThrow('first error');
    expect(db.inTransaction).toBe(true);
    db.exec('ROLLBACK');
  });
});
