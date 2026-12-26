// @layer module. S48 R34 / AC32: a job a plugin defined and never started is named in one warning when its register window closes.
import type { M2Job } from '@exile-workbench/workers';
import { describe, expect, it } from 'vitest';
import { tickJob, world } from './plugin-context.testing.ts';

const notAsked = (): never => {
  throw new Error('not asked');
};

const jobInto = (starts: string[]): M2Job => ({
  kind: 'in-process',
  start: () => {
    starts.push('start');
  },
  runNow: notAsked,
  request: notAsked,
  cancel: () => false,
  progress: () => null,
  status: notAsked,
  stop: async () => Promise.resolve(),
});

const specOf = (name: string) => ({
  ...tickJob(async () => Promise.resolve('unchanged')),
  name,
});

describe('R34: a job that was never started (AC32)', () => {
  it('warns once for each idle job at the close of the window, not for a started one, and a later start works', () => {
    const starts: string[] = [];
    const { issued, named } = world({ job: jobInto(starts) });
    const { jobs } = issued.ctx;
    jobs.define(specOf('started')).start();
    const idle = jobs.define(specOf('idle'));
    expect(named('plugin.job-not-started')).toEqual([]);

    issued.endWindow();
    issued.endWindow();
    const warned = named('plugin.job-not-started');
    expect(warned.map((l) => [l['plugin'], l['job'], l['level']])).toEqual([['acme', 'idle', 40]]);

    idle.start();
    expect(starts).toEqual(['start', 'start']);
    expect(named('plugin.job-not-started')).toHaveLength(1);
  });
});
