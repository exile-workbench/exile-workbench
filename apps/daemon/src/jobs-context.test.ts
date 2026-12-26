// @layer unit. S10 R3, R16, D-S10P-6: a module's ctx.jobs over the run's registry slot, under the module's name.
import type { JobRegistry, JobSpec, JobStateApi, M2Job } from '@exile-workbench/workers';
import { describe, expect, it } from 'vitest';
import { jobsContextOf } from './jobs-context.ts';

const SPEC = {
  name: 'backup',
  game: 'poe2',
  intervalMs: 1000,
  ceilingMs: 1000,
  jitter: 0,
  standDownMs: 1000,
  degradedAfterMs: 1000,
  presence: { policy: 'ignore', unknown: 'run' },
  enabled: () => true,
  tick: async () => Promise.resolve('unchanged'),
} as const satisfies JobSpec;

const unused = (): never => {
  throw new Error('not used');
};

const JOB = {
  kind: 'in-process',
  start: unused,
  runNow: unused,
  request: unused,
  cancel: unused,
  progress: unused,
  status: unused,
  stop: unused,
} as const satisfies M2Job;

// A registry that records who asked: the owner rule itself is the registry's (Task 15), so the fake refuses like it.
const fakeRegistry = () => {
  const calls: string[] = [];
  const owners = new Map<string, string>();
  const registry: Pick<JobRegistry, 'define' | 'stateFor'> = {
    define: (module, spec) => {
      calls.push(`define ${module} ${spec.name}`);
      owners.set(spec.name, module);
      return JOB;
    },
    stateFor: (module): JobStateApi => ({
      get: (job, key) => {
        if (owners.get(job) !== module) {
          throw new Error(`job "${job}" is not defined by module "${module}"`);
        }
        calls.push(`get ${module} ${job} ${key}`);
        return { ok: true, value: null };
      },
      put: (job, key) => {
        calls.push(`put ${module} ${job} ${key}`);
      },
    }),
  };
  return { calls, registry };
};

describe('jobs context', () => {
  it("define before the jobs module registered throws naming the module, state for another module's job throws, and define after it builds the job under the caller's name", () => {
    const fake = fakeRegistry();
    const slot: { registry: Pick<JobRegistry, 'define' | 'stateFor'> | null } = { registry: null };
    const backup = jobsContextOf('backup', () => slot.registry);
    const ninja = jobsContextOf('ninja', () => slot.registry);

    expect(() => backup.define(SPEC)).toThrow(
      'backup defines a job before the jobs module registered',
    );
    expect(() => backup.state.get('backup', 'k')).toThrow(
      'backup reads job state before the jobs module registered',
    );

    slot.registry = fake.registry;
    expect(backup.define(SPEC)).toBe(JOB);
    expect(fake.calls).toEqual(['define backup backup']);
    expect(backup.state.get('backup', 'k')).toEqual({ ok: true, value: null });
    expect(() => ninja.state.get('backup', 'k')).toThrow(
      'job "backup" is not defined by module "ninja"',
    );
    expect(fake.calls).toEqual(['define backup backup', 'get backup backup k']);
  });
});
