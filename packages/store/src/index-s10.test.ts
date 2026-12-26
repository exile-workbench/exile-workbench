// @layer unit. S10 Task 11: the jobs store types resolve from the package entry, imported by package name as the daemon tasks import them.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { JobRunInsert, JobRunRecord, JobsStore, Store } from '@exile-workbench/store';

describe('store exports s10', () => {
  it('the types JobsStore, JobRunRecord and JobRunInsert resolve from the package entry', () => {
    const insert: JobRunInsert = {
      job: 'backup',
      game: null,
      trigger: 'manual',
      pid: null,
      started_at: 1,
      ended_at: 2,
      outcome: 'ok',
      exit_code: 0,
      stopped_by: null,
      error: null,
      progress_n: null,
      progress_m: null,
      log_tail: '',
    };
    const record: JobRunRecord = { ...insert, id: 7 };

    expectTypeOf<Store['jobs']>().toEqualTypeOf<JobsStore>();
    expectTypeOf<Parameters<JobsStore['insertRun']>[0]>().toEqualTypeOf<JobRunInsert>();
    expect([record.id, record.job]).toEqual([7, 'backup']);
  });
});
