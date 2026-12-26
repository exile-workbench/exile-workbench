// @layer unit (in-memory SQLite migrated with every module's folders, a writer over a memory archive and fake clocks). S10 R10, R12, R18, R21: the job_runs insert and its reads.
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import { createAppender } from '../archive/appender.ts';
import type { StoreLogger } from '../deps.ts';
import { createWriter } from '../writer/writer.ts';
import { createJobRuns, type JobRunInsert, type JobRunRecord, type JobRuns } from './runs.ts';

const NOW = Date.UTC(2026, 9, 30, 12, 0, 0);
const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

const run = (overrides: Partial<JobRunInsert>): JobRunInsert => ({
  job: 'backup',
  game: null,
  trigger: 'schedule',
  pid: 4242,
  started_at: NOW,
  ended_at: NOW + 1_000,
  outcome: 'yielded',
  exit_code: 0,
  stopped_by: null,
  error: null,
  progress_n: 3,
  progress_m: 10,
  log_tail: 'line one\nline two',
  ...overrides,
});

type Harness = {
  readonly db: Database.Database;
  readonly runs: JobRuns;
  readonly names: string[];
  readonly insert: (row: JobRunInsert) => ReturnType<JobRuns['insertRun']>;
};

const harness = (options: { readonly readDb?: Database.Database } = {}): Harness => {
  const mono = new FakeMonoClock();
  const clocks = fakeStoreClocks(new FakeWallClock(NOW), mono);
  const db = migratedMemoryDb(fullSchemaFolders());
  const appender = createAppender({
    fs: new MemoryArchive(mono),
    clocks,
    logger: silent,
    onResult: () => undefined,
  });
  const writer = createWriter({ db, appender, clocks, logger: silent });
  const names: string[] = [];
  const runs = createJobRuns({
    writer,
    readDb: options.readDb ?? db,
    timed: (name, read) => {
      names.push(name);
      return read();
    },
  });
  return {
    db,
    runs,
    names,
    insert: async (row) => {
      const result = runs.insertRun(row);
      await mono.advanceAsync(0);
      return result;
    },
  };
};

const ids = (result: { ok: true; value: readonly JobRunRecord[] } | { ok: false }): unknown =>
  result.ok ? result.value.map((row) => row.id) : result;

describe('job runs', () => {
  it('insertRun answers the row id after its batch commits and a refused insert answers Err', async () => {
    const h = harness();

    const first = h.runs.insertRun(run({}));
    await Promise.resolve();
    const rowsBeforeBatch: unknown = h.db.prepare('SELECT count(*) FROM job_runs').pluck().get();
    const firstSettled = await h.insert(run({ job: 'other' }));
    // STRICT refuses a TEXT in an INTEGER column: the database rejects the op.
    const bad: JobRunInsert = Object.assign(run({}), { pid: 'not a pid' });
    const refused = await h.insert(bad);

    expect(rowsBeforeBatch).toBe(0);
    expect(await first).toEqual({ ok: true, value: { id: 1 } });
    expect(firstSettled).toEqual({ ok: true, value: { id: 2 } });
    expect(refused.ok).toBe(false);
    expect(refused.ok ? null : refused.error.code).toBe('store.write');
    expect(h.db.prepare('SELECT * FROM job_runs WHERE id = 1').get()).toEqual({
      id: 1,
      ...run({}),
    });
    expect(h.db.prepare('SELECT count(*) FROM job_runs').pluck().get()).toBe(2);
  });

  it('over 25 rows of two jobs newestRuns answers the newest n of one job, runsPage answers 20 newest first by id, limit 5 before the 6th newest answers the next 5, and newestChanged answers the newest changed row or null', async () => {
    const h = harness();
    const backupIds: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      const outcome = i === 7 || i === 12 ? 'changed' : 'yielded';
      const inserted = await h.insert(run({ outcome, ended_at: NOW + i }));
      await h.insert(run({ job: 'ninja', outcome: 'changed', ended_at: NOW + 100 + i }));
      backupIds.push(inserted.ok ? inserted.value.id : -1);
    }
    const newestFirst = [...backupIds].reverse();
    const sixthNewest = newestFirst[5];

    const three = h.runs.newestRuns('backup', 3);
    const page = h.runs.runsPage('backup', { limit: 20 });
    const next = h.runs.runsPage('backup', { limit: 5, before: sixthNewest ?? 0 });
    const changed = h.runs.newestChanged('backup');
    const none = h.runs.newestChanged('nothing');
    const broken = harness({ readDb: new Database(':memory:') }).runs.newestRuns('backup', 1);

    expect(ids(three)).toEqual(newestFirst.slice(0, 3));
    expect(three.ok ? three.value[0] : three).toEqual({
      id: newestFirst[0],
      ...run({ ended_at: NOW + 24 }),
    });
    expect(ids(page)).toEqual(newestFirst.slice(0, 20));
    expect(ids(next)).toEqual(newestFirst.slice(6, 11));
    expect(changed).toEqual({
      ok: true,
      value: { id: backupIds[12], ...run({ outcome: 'changed', ended_at: NOW + 12 }) },
    });
    expect(none).toEqual({ ok: true, value: null });
    expect(broken.ok ? null : broken.error.code).toBe('store.read');
    expect(h.names).toEqual([
      'jobs.newest-runs',
      'jobs.runs-page',
      'jobs.runs-page',
      'jobs.newest-changed',
      'jobs.newest-changed',
    ]);
  });
});
