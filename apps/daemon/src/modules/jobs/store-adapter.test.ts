// @layer unit (the real Store over in-memory SQLite migrated with the daemon's folders, fake clocks). S10 R10, R12, R16, R21: the store adapter's row mapping both ways.
import type { JobRunRow } from '@exile-workbench/contracts';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { JobRunInsert } from '@exile-workbench/store';
import type { createJobRegistry, JobRunDraft } from '@exile-workbench/workers';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationFolders } from '../../migration-folders.ts';
import { createJobsStoreAdapter, type JobsStoreAdapter } from './store-adapter.ts';

const T0 = 1_793_016_000_000;

const draft = (overrides: Partial<JobRunDraft>): JobRunDraft => ({
  job: 'backup',
  game: null,
  trigger: 'run-now',
  pid: 4242,
  startedAt: T0,
  endedAt: T0 + 5_000,
  outcome: 'changed',
  exitCode: 0,
  stoppedBy: null,
  error: null,
  progress: { n: 7, m: 7 },
  logTail: 'one\ntwo',
  ...overrides,
});

const rawInsert = (overrides: Partial<JobRunInsert>): JobRunInsert => ({
  job: 'backup',
  game: null,
  trigger: 'schedule',
  pid: null,
  started_at: T0,
  ended_at: T0 + 1,
  outcome: 'failed',
  exit_code: null,
  stopped_by: null,
  error: 'spawn ENOENT',
  progress_n: null,
  progress_m: null,
  log_tail: '',
  ...overrides,
});

type Rig = { readonly test: TestStore; readonly adapter: JobsStoreAdapter };

describe('store adapter', () => {
  const opened: TestStore[] = [];
  const rig = (): Rig => {
    const test = createTestStore({ folders: migrationFolders(), now: T0 });
    opened.push(test);
    return { test, adapter: createJobsStoreAdapter(test.store.jobs) };
  };
  // Every write commits on the writer's next turn of the fake monotonic clock.
  const settle = async <T>(test: TestStore, pending: Promise<T>): Promise<T> => {
    await test.mono.advanceAsync(0);
    return pending;
  };
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  it('a JobRunRow written through the adapter reads back equal, progress n and m both null or both set', async () => {
    const { test, adapter } = rig();
    const withProgress = draft({});
    const without = draft({
      trigger: 'catch-up',
      pid: null,
      outcome: 'failed',
      exitCode: null,
      error: 'spawn ENOENT',
      progress: null,
      logTail: '',
    });
    const killed = draft({
      game: 'poe2',
      outcome: 'yielded',
      exitCode: null,
      stoppedBy: 'game',
      progress: { n: 2, m: 9 },
    });

    const ids = [
      await settle(test, adapter.history.append(withProgress)),
      await settle(test, adapter.history.append(without)),
      await settle(test, adapter.history.append(killed)),
    ];
    const expected: JobRunRow[] = [
      { id: 3, ...killed },
      { id: 2, ...without },
      { id: 1, ...withProgress },
    ];
    const stored = test.store.jobs.newestRuns('backup', 3);

    expect(ids).toEqual([1, 2, 3].map((id) => ({ ok: true, value: { id } })));
    expect(adapter.history.newest('backup', 3)).toEqual({ ok: true, value: expected });
    expect(adapter.runsPage('backup', { limit: 2, before: 3 })).toEqual({
      ok: true,
      value: expected.slice(1),
    });
    expect(adapter.history.newestChanged('backup')).toEqual({ ok: true, value: expected[2] });
    expect(adapter.history.newestChanged('other')).toEqual({ ok: true, value: null });
    expect(stored.ok ? stored.value.map((r) => [r.progress_n, r.progress_m]) : stored).toEqual([
      [2, 9],
      [null, null],
      [7, 7],
    ]);
  });

  it('a half-set progress pair reads as no progress, an unknown trigger word as a read error', async () => {
    const { test, adapter } = rig();
    await settle(test, test.store.jobs.insertRun(rawInsert({ progress_n: 2 })));
    await settle(test, test.store.jobs.insertRun(rawInsert({ job: 'odd', trigger: 'cron' })));

    const half = adapter.history.newest('backup', 1);
    const odd = adapter.runsPage('odd', { limit: 20 });

    expect(half.ok ? half.value[0]?.progress : half).toBeNull();
    expect(odd).toMatchObject({ ok: false, error: { code: 'store.read' } });
    expect(odd.ok ? null : odd.error.detail).toMatch(/^job_runs row 2 unreadable/);
  });

  it('the state port reads back what it put, an absent key as null', async () => {
    const { test, adapter } = rig();
    adapter.state.put('backup', 'standDown', '{"untilMs":1}');
    // The put is queued: a later awaited write commits after it.
    await settle(test, adapter.history.append(draft({})));

    expect(adapter.state.get('backup', 'standDown')).toEqual({ ok: true, value: '{"untilMs":1}' });
    expect(adapter.state.get('backup', 'other')).toEqual({ ok: true, value: null });
  });

  it('the adapter is the registry history port', () => {
    const { adapter } = rig();
    const port: Parameters<typeof createJobRegistry>[0]['history'] = adapter.history;

    expect(port).toBe(adapter.history);
  });
});
