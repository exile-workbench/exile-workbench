// @layer unit (in-memory SQLite migrated with every module's folders, a guarded writer over a memory archive and fake clocks; a read worker's `new Worker` throws in this layer). S10 R16, AC16b: the job_state put and get.
import Database from 'better-sqlite3';
import { describe, expect, it, type MockInstance, vi } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { MODULE_TABLES } from '../generated/module-tables.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import type { SqlOp } from '../writer/ops.ts';
import { judgeStatement } from '../writer/statement-guard.ts';
import { createWriter, type Writer, type WriteResult } from '../writer/writer.ts';
import { createJobState, type JobState } from './state.ts';

const NOW = Date.UTC(2026, 9, 30, 12, 0, 0);
const OP_OVERHEAD_BYTES = 64;
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

type Harness = {
  readonly raw: Database.Database;
  readonly wall: FakeWallClock;
  readonly state: JobState;
  readonly ops: SqlOp[];
  readonly results: Promise<WriteResult>[];
  readonly durable: MockInstance<Writer['submitDurable']>;
  readonly names: string[];
  readonly prepare: MockInstance<Database.Database['prepare']>;
  readonly settle: () => Promise<void>;
};

const harness = (): Harness => {
  const wall = new FakeWallClock(NOW);
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(wall, mono);
  const raw = migratedMemoryDb(fullSchemaFolders());
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const inner = createWriter({
    db: guardWriterDb(raw, MUTABLE_TABLES),
    appender,
    clocks,
    logger: silent,
  });
  const ops: SqlOp[] = [];
  const results: Promise<WriteResult>[] = [];
  const durable = vi.fn(inner.submitDurable);
  const writer: Writer = {
    ...inner,
    submit: async (op) => {
      ops.push(op);
      const result = inner.submit(op);
      results.push(result);
      return result;
    },
    submitDurable: durable,
  };
  const names: string[] = [];
  const prepare = vi.spyOn(raw, 'prepare');
  const state = createJobState({
    writer,
    readDb: raw,
    clocks,
    logger: silent,
    timed: (name, read) => {
      names.push(name);
      return read();
    },
  });
  return {
    raw,
    wall,
    state,
    ops,
    results,
    durable,
    names,
    prepare,
    settle: async () => {
      await mono.advanceAsync(0);
      await Promise.all(results);
    },
  };
};

const rowsOf = (raw: Database.Database): unknown =>
  raw.prepare('SELECT job, key, value, updated_at FROM job_state ORDER BY job, key').all();

describe('job state', () => {
  it("put submits one op through the writer's batched path with a submitDurable spy at 0 and updated_at from the fake wall clock, a second put of the key overwrites it, and get reads the main-thread read connection with no read worker started", async () => {
    const h = harness();
    expect(h.state.get('backup', 'stand-down')).toEqual({ ok: true, value: null });

    h.state.put('backup', 'stand-down', '{"until":1}');
    await h.settle();
    expect(h.ops.map((op) => [op.kind, op.bytes])).toEqual([
      [
        'job_state',
        'backup'.length + 'stand-down'.length + '{"until":1}'.length + OP_OVERHEAD_BYTES,
      ],
    ]);
    expect(rowsOf(h.raw)).toEqual([
      { job: 'backup', key: 'stand-down', value: '{"until":1}', updated_at: NOW },
    ]);

    h.wall.advance(5_000);
    h.state.put('backup', 'stand-down', '{"until":2}');
    await h.settle();
    expect(h.ops).toHaveLength(2);
    expect(rowsOf(h.raw)).toEqual([
      { job: 'backup', key: 'stand-down', value: '{"until":2}', updated_at: NOW + 5_000 },
    ]);
    // The guarded handle admitted both upserts.
    expect(await Promise.all(h.results)).toEqual([
      { ok: true, value: undefined },
      { ok: true, value: undefined },
    ]);
    expect(h.durable).toHaveBeenCalledTimes(0);

    h.prepare.mockClear();
    expect(h.state.get('backup', 'stand-down')).toEqual({ ok: true, value: '{"until":2}' });
    expect(h.state.get('ninja', 'stand-down')).toEqual({ ok: true, value: null });
    // Both reads ran on the handed connection, synchronously, each timed.
    expect(h.prepare).toHaveBeenCalledTimes(2);
    expect(h.names).toEqual(['jobs.state', 'jobs.state', 'jobs.state']);
  });

  it('a refused put and a rejected submit each log one error with the job and the key and never throw', async () => {
    const putOnce = async (
      submit: Writer['submit'],
    ): Promise<ReturnType<typeof vi.fn<StoreLogger['error']>>> => {
      let loggedOnce: () => void = () => undefined;
      const logged = new Promise<void>((resolve) => {
        loggedOnce = resolve;
      });
      const error = vi.fn<StoreLogger['error']>(() => {
        loggedOnce();
      });
      const mono = new FakeMonoClock();
      const state = createJobState({
        writer: { submit },
        readDb: migratedMemoryDb(fullSchemaFolders()),
        clocks: fakeStoreClocks(new FakeWallClock(NOW), mono),
        logger: { ...silent, error },
      });
      // Returns, never throws: the log is the only effect.
      state.put('backup', 'stand-down', '{}');
      await logged;
      await mono.advanceAsync(0);
      return error;
    };
    const refused = Promise.resolve<WriteResult>({
      ok: false,
      error: { code: 'store.write', detail: 'refused' },
    });
    const refusedLog = await putOnce(async () => refused);
    expect(refusedLog.mock.calls).toEqual([
      [{ job: 'backup', key: 'stand-down', error: 'store.write: refused' }, 'job state put failed'],
    ]);
    const rejected = Promise.reject(new Error('writer gone'));
    rejected.catch(() => undefined);
    const rejectedLog = await putOnce(async () => rejected);
    expect(rejectedLog.mock.calls).toEqual([
      [{ job: 'backup', key: 'stand-down', error: 'writer gone' }, 'job state put failed'],
    ]);
  });

  it('get answers a store.read Err for a row whose value is not text and for a closed connection', () => {
    const clocks = fakeStoreClocks(new FakeWallClock(NOW), new FakeMonoClock());
    const migrated = migratedMemoryDb(fullSchemaFolders());
    // The migrated STRICT table refuses a non-text value, so only a drifted read connection can answer one.
    expect(() =>
      migrated
        .prepare('INSERT INTO job_state (job, key, value, updated_at) VALUES (?, ?, ?, ?)')
        .run('backup', 'stand-down', Buffer.from([0]), NOW),
    ).toThrow(/cannot store BLOB value in TEXT column/);
    const drifted = new Database(':memory:');
    drifted.exec('CREATE TABLE job_state (job, key, value, updated_at)');
    drifted
      .prepare('INSERT INTO job_state (job, key, value, updated_at) VALUES (?, ?, ?, ?)')
      .run('backup', 'stand-down', 42, NOW);
    const onDrifted = createJobState({
      writer: { submit: async () => Promise.resolve({ ok: true, value: undefined }) },
      readDb: drifted,
      clocks,
      logger: silent,
    }).get('backup', 'stand-down');
    expect(onDrifted).toMatchObject({ ok: false, error: { code: 'store.read' } });

    migrated.close();
    const onClosed = createJobState({
      writer: { submit: async () => Promise.resolve({ ok: true, value: undefined }) },
      readDb: migrated,
      clocks,
      logger: silent,
    }).get('backup', 'stand-down');
    expect(onClosed).toMatchObject({ ok: false, error: { code: 'store.read' } });
  });

  it('with the job_state entry the guard still refuses an UPDATE or DELETE of every other table, job_runs included, a DELETE of job_state and an UPDATE of its key columns', () => {
    const mutable = new Set(MUTABLE_TABLES.map((entry) => entry.table));
    const others = Object.values(MODULE_TABLES)
      .flat()
      .filter((table) => !mutable.has(table));
    expect(others).toContain('job_runs');
    for (const table of others) {
      expect(judgeStatement(`UPDATE "${table}" SET "x" = ?`, MUTABLE_TABLES).ok, table).toBe(false);
      expect(judgeStatement(`DELETE FROM "${table}"`, MUTABLE_TABLES).ok, table).toBe(false);
    }
    expect(judgeStatement('DELETE FROM "job_state" WHERE "job" = ?', MUTABLE_TABLES).ok).toBe(
      false,
    );
    expect(judgeStatement('UPDATE "job_state" SET "job" = ?', MUTABLE_TABLES).ok).toBe(false);
    expect(judgeStatement('UPDATE "job_state" SET "key" = ?', MUTABLE_TABLES).ok).toBe(false);
    expect(
      judgeStatement(
        'REPLACE INTO "job_state" ("job", "key", "value", "updated_at") VALUES (?, ?, ?, ?)',
        MUTABLE_TABLES,
      ).ok,
    ).toBe(false);
  });
});
