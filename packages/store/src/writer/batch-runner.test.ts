// @layer unit. S5 R6, R7: a reject-class op leaves the batch with one store-rejected line, a retry-class error commits nothing.
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { M1_FOLDERS, migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { createBatchRunner, type BatchRunnerDeps } from './batch-runner.ts';
import type { SqlOp } from './ops.ts';

const NOON_26 = Date.UTC(2026, 9, 26, 12, 0, 0);
const REJECTED_FILE = 'store-rejected/2026-10-26.jsonl';

const RejectedLineSchema = z.object({
  v: z.literal(1),
  ts: z.number(),
  op: z.string(),
  error: z.object({ code: z.string(), message: z.string() }),
  row: z.record(z.string(), z.unknown()),
});

type Logger = StoreLogger & { readonly warns: object[] };
const recordingLogger = (): Logger => {
  const warns: object[] = [];
  return { info: () => undefined, warn: (obj) => warns.push(obj), error: () => undefined, warns };
};

const INSERT_CHECK = `INSERT INTO price_checks (ts, kind, origin, item_hash, item_text, searches, fetches)
  VALUES (@ts, @kind, @origin, @item_hash, @item_text, @searches, @fetches)`;

const checkRow = (hash: string, searches: unknown): Readonly<Record<string, unknown>> => ({
  ts: NOON_26,
  kind: 'run',
  origin: 'test',
  item_hash: hash,
  item_text: `item ${hash}`,
  searches,
  fetches: 0,
});

const insertCheck = (hash: string, searches: unknown): SqlOp => {
  const row = checkRow(hash, searches);
  return {
    kind: 'price.check',
    bytes: 100,
    row,
    run: (db) => {
      db.prepare(INSERT_CHECK).run(row);
    },
  };
};

type Harness = {
  readonly db: Database.Database;
  readonly fs: MemoryArchive;
  readonly logger: Logger;
  readonly deps: BatchRunnerDeps;
};

const harness = (fault?: BatchRunnerDeps['fault']): Harness => {
  const wall = new FakeWallClock(NOON_26);
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(wall, mono);
  const fs = new MemoryArchive(mono);
  const logger = recordingLogger();
  const db = migratedMemoryDb(M1_FOLDERS);
  const appender = createAppender({ fs, clocks, logger, onResult: () => undefined });
  const base = { db, appender, clocks, logger };
  return { db, fs, logger, deps: fault === undefined ? base : { ...base, fault } };
};

const hashes = (db: Database.Database): string[] =>
  db
    .prepare('SELECT item_hash FROM price_checks ORDER BY id')
    .pluck()
    .all()
    .map((value) => String(value));

describe('batch runner', () => {
  it('TEXT in an INTEGER column rejects only that op, the others commit and the store-rejected stream holds one line with its row and error', async () => {
    const h = harness();
    const ops = [insertCheck('a', 1), insertCheck('bad', 'many'), insertCheck('c', 3)];

    const outcome = await createBatchRunner(h.deps).run(ops);

    expect(hashes(h.db)).toEqual(['a', 'c']);
    expect(outcome.committed).toEqual([ops[0], ops[2]]);
    expect(outcome.retryable).toBeNull();
    expect(outcome.rejected).toHaveLength(1);
    const [rejected] = outcome.rejected;
    expect(rejected?.op).toBe(ops[1]);
    expect(rejected?.error.code).toBe('SQLITE_CONSTRAINT_DATATYPE');
    expect(rejected?.ref).toMatchObject({ file: REJECTED_FILE, offset: 0 });

    const text = new TextDecoder().decode(h.fs.bytesOf(REJECTED_FILE));
    const lines = text.split('\n').filter((line) => line !== '');
    expect(lines).toHaveLength(1);
    const parsed = parseJson(lines[0] ?? '', RejectedLineSchema, 'store-rejected line');
    expect(parsed.ok).toBe(true);
    expect(parsed.ok ? parsed.value : null).toMatchObject({
      v: 1,
      ts: NOON_26,
      op: 'price.check',
      error: { code: 'SQLITE_CONSTRAINT_DATATYPE' },
      row: checkRow('bad', 'many'),
    });
    expect(h.logger.warns).toContainEqual(
      expect.objectContaining({ ref: rejected?.ref, code: 'SQLITE_CONSTRAINT_DATATYPE' }),
    );
  });

  it('an op whose run throws an error outside the retry codes is rejected with one store-rejected line and the good op beside it commits', async () => {
    const h = harness();
    const ops = [insertCheck('bad', { not: 'bindable' }), insertCheck('good', 1)];

    const outcome = await createBatchRunner(h.deps).run(ops);

    expect(hashes(h.db)).toEqual(['good']);
    expect(outcome.committed).toEqual([ops[1]]);
    expect(outcome.retryable).toBeNull();
    expect(outcome.rejected.map((r) => r.op)).toEqual([ops[0]]);
    expect(outcome.rejected[0]?.ref).toMatchObject({ file: REJECTED_FILE, offset: 0 });
    const text = new TextDecoder().decode(h.fs.bytesOf(REJECTED_FILE));
    const lines = text.split('\n').filter((line) => line !== '');
    expect(lines).toHaveLength(1);
    const parsed = parseJson(lines[0] ?? '', RejectedLineSchema, 'store-rejected line');
    expect(parsed.ok ? parsed.value : null).toMatchObject({
      op: 'price.check',
      row: checkRow('bad', { not: 'bindable' }),
    });
  });

  it('an unknown error outside any op stays retryable and rejects nothing', async () => {
    const h = harness(() => 'EWEIRD');

    const outcome = await createBatchRunner(h.deps).run([insertCheck('a', 1)]);

    expect(outcome.retryable?.code).toBe('EWEIRD');
    expect(outcome.rejected).toEqual([]);
    expect(h.fs.bytesOf(REJECTED_FILE)).toBeUndefined();
  });

  it('SQLITE_FULL commits nothing and returns the batch as retryable', async () => {
    const attempts: number[] = [];
    const h = harness((attempt) => {
      attempts.push(attempt);
      return 'SQLITE_FULL';
    });
    const ops = [insertCheck('a', 1), insertCheck('b', 2)];

    const outcome = await createBatchRunner(h.deps).run(ops);

    expect(attempts).toEqual([1]);
    expect(outcome.committed).toEqual([]);
    expect(outcome.rejected).toEqual([]);
    expect(outcome.retryable?.code).toBe('SQLITE_FULL');
    expect(hashes(h.db)).toEqual([]);
    expect(h.db.inTransaction).toBe(false);
    expect(h.fs.bytesOf(REJECTED_FILE)).toBeUndefined();
  });
});
