// @layer unit. S29 R8 (D-S29X-3): an in-process tick is told what started it, so a tick can tell the user's Run now.
import { describe, expect, it } from 'vitest';
import { flush } from '@exile-workbench/config/testing';
import { createJob, type Job } from './job.ts';
import type { Trigger } from './run-record.ts';

/** A job whose one armed timer fires by hand, and the trigger of each tick. */
const rig = (): {
  readonly job: Job;
  readonly seen: (Trigger | undefined)[];
  readonly wake: () => void;
} => {
  const seen: (Trigger | undefined)[] = [];
  let armed: () => void = () => undefined;
  const job = createJob(
    {
      name: 'x',
      game: 'poe1',
      intervalMs: 1000,
      ceilingMs: 1000,
      jitter: 0,
      standDownMs: 1000,
      degradedAfterMs: 1000,
      presence: { policy: 'ignore', unknown: 'run' },
      enabled: () => true,
      tick: async (_signal, trigger) => {
        seen.push(trigger);
        return Promise.resolve('unchanged');
      },
    },
    {
      clock: {
        now: () => 0,
        setTimer: (_ms, fn) => {
          armed = fn;
          return () => undefined;
        },
      },
      wallMs: () => 0,
      rng: () => 0.5,
    },
  );
  return {
    job,
    seen,
    wake: () => {
      armed();
    },
  };
};

describe('the trigger of an in-process tick', () => {
  it('a wake hands schedule, runNow and a Run now request hand run-now', async () => {
    const { job, seen, wake } = rig();
    job.start();
    wake();
    await flush();
    await job.runNow({ force: false });
    expect(job.request({ force: false })).toEqual({ kind: 'started' });
    await flush();
    expect(seen).toEqual(['schedule', 'run-now', 'run-now']);
    job.stop();
  });
});
