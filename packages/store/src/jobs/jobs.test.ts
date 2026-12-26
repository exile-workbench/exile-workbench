// @layer module. S10 R5, R10, R16: createTestStore answers store.jobs, its writes go through the armed statement guard and the closed gate.
import { describe, expect, it, vi } from 'vitest';
import { createTestStore } from '../../testing/create-test-store.ts';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { MemoryArchive } from '../../testing/memory-archive.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import type { StoreLogger } from '../deps.ts';
import { wrapReadConnection } from '../read-conn.ts';
import { DERIVERS } from '../rebuild/derivers.ts';
import type { Settings } from '../settings/settings.ts';
import { assembleStore } from '../store.ts';
import type { JobRunInsert } from './runs.ts';

const NOON_30 = Date.UTC(2026, 9, 30, 12, 0, 0);

const run = {
  job: 'backup',
  game: null,
  trigger: 'schedule',
  pid: 4242,
  started_at: NOON_30,
  ended_at: NOON_30 + 1000,
  outcome: 'ok',
  exit_code: 0,
  stopped_by: null,
  error: null,
  progress_n: 3,
  progress_m: 3,
  log_tail: 'done',
} as const satisfies JobRunInsert;

const noSettings = {
  read: () => ({ v: 1 }),
  update: async () =>
    Promise.resolve({ ok: false, error: { code: 'store.settings', detail: 'no schemas' } }),
} as const satisfies Settings;

describe('jobs store', () => {
  it('createTestStore answers store.jobs whose insertRun lands a row newestRuns reads, whose putState passes the armed statement guard (armGuard, S9 Task 21) and round-trips through getState, and whose writes after close answer the closed refusal', async () => {
    const { store, mono } = createTestStore({ folders: fullSchemaFolders(), now: NOON_30 });

    // The writer flushes on the fake clock's 0 ms batch timer.
    const pending = store.jobs.insertRun(run);
    await mono.advanceAsync(0);
    const inserted = await pending;
    expect(inserted.ok).toBe(true);
    const id = inserted.ok ? inserted.value.id : -1;
    expect(store.jobs.newestRuns('backup', 5)).toEqual({ ok: true, value: [{ ...run, id }] });

    // The upsert runs on the writer handle assembleStore armed (armGuard): job_state is its one mutable table here.
    store.jobs.putState('backup', 'cursor', 'a');
    await mono.advanceAsync(0);
    await vi.waitFor(() => {
      expect(store.jobs.getState('backup', 'cursor')).toEqual({ ok: true, value: 'a' });
    });
    store.jobs.putState('backup', 'cursor', 'b');
    await mono.advanceAsync(0);
    await vi.waitFor(() => {
      expect(store.jobs.getState('backup', 'cursor')).toEqual({ ok: true, value: 'b' });
    });

    await store.close();
    expect(await store.jobs.insertRun(run)).toEqual({
      ok: false,
      error: { code: 'store.write', detail: 'the store is closed' },
    });
    // A refused put returns (a throw fails the test here), the refusal goes to the logger (below).
    store.jobs.putState('backup', 'cursor', 'c');

    // The same assembly with a logger seen: a put after close logs the closed refusal once.
    const mono2 = new FakeMonoClock();
    const clocks = fakeStoreClocks(new FakeWallClock(NOON_30), mono2);
    const error = vi.fn<StoreLogger['error']>();
    const logger: StoreLogger = { info: () => undefined, warn: () => undefined, error };
    const db = migratedMemoryDb(fullSchemaFolders());
    const seen = assembleStore({
      db,
      readDb: wrapReadConnection(db, clocks, logger),
      archiveFs: new MemoryArchive(mono2),
      settings: noSettings,
      clocks,
      logger,
      path: ':memory:',
      quickCheck: null,
      durableFull: false,
      readWorker: null,
      tailRepair: false,
      derivers: DERIVERS,
    });
    await seen.close();
    seen.jobs.putState('backup', 'cursor', 'c');
    await vi.waitFor(() => {
      expect(error).toHaveBeenCalledWith(
        { job: 'backup', key: 'cursor', error: 'store.write: the store is closed' },
        'job state put failed',
      );
    });
    expect(error).toHaveBeenCalledTimes(1);
  });
});
