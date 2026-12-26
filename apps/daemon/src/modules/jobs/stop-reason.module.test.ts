// @layer module. S27 R17a: the daemon's stop aborts a job's tick with the reason a transport reads as the stop.
import { SEND_ABORT } from '@exile-workbench/trade';
import { describe, expect, it } from 'vitest';
import { storeWith, testModuleContext } from '../../module-context.testing.ts';
import { jobsModule } from './index.ts';

const unused = (): never => {
  throw new Error('not used');
};

describe('jobs stop', () => {
  it('a tick in flight is aborted with the stopped reason', async () => {
    const store = storeWith({
      append: unused,
      appendAnswer: unused,
      appendLine: unused,
      writable: unused,
      read: unused,
    });
    const ctx = testModuleContext('jobs', {
      store: {
        ...store,
        jobs: {
          ...store.jobs,
          newestRuns: () => ({ ok: true, value: [] }),
          newestChanged: () => ({ ok: true, value: null }),
          getState: () => ({ ok: true, value: null }),
        },
      },
    });
    const started = await jobsModule.start(ctx, {});
    const held = Promise.withResolvers<AbortSignal>();
    const job = started.jobs?.define('shop-watch', {
      kind: 'in-process',
      name: 'shop-watch-poe2',
      game: 'poe2',
      intervalMs: 3_600_000,
      ceilingMs: 3_600_000,
      jitter: 0.1,
      standDownMs: 3_600_000,
      degradedAfterMs: 3_600_000,
      presence: { policy: 'ignore', unknown: 'run' },
      enabled: () => true,
      tick: async (signal) => {
        held.resolve(signal);
        return new Promise<never>(() => undefined);
      },
    });
    expect(job?.request({ force: true })).toEqual({ kind: 'started' });
    const signal = await held.promise;
    await started.stop?.();
    expect(signal.reason).toBe(SEND_ABORT.stopped);
  });
});
