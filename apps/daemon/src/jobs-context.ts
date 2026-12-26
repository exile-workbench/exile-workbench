// A module's `ctx.jobs` (S10 R3, D-S10P-6): the run's one registry slot seen under the calling module's name, never as a peer.
import type { JobRegistry, JobSpec, JobStateApi, M2Job } from '@exile-workbench/workers';

/** What a module may do with jobs: define its own and read or write their durable state (R3, R16). */
export type JobsContext = {
  /** Builds the job under the calling module's name. Throws before the jobs module registered and on a known name. */
  readonly define: (spec: JobSpec) => M2Job;
  /** The durable state of the calling module's jobs: another module's job throws (R16). */
  readonly state: JobStateApi;
};

/** The registry the `jobs` module handed back, null until it registered. Read at each call. */
type RegistrySlot = () => Pick<JobRegistry, 'define' | 'stateFor'> | null;

/** R3: a call before the jobs module registered is a registry-order bug, as `modules.ts`'s recordViolation. */
export const jobsContextOf = (module: string, slot: RegistrySlot): JobsContext => {
  const registry = (what: string): Pick<JobRegistry, 'define' | 'stateFor'> => {
    const found = slot();
    if (found === null) {
      throw new Error(`${module} ${what} before the jobs module registered`);
    }
    return found;
  };
  return {
    define: (spec) => registry('defines a job').define(module, spec),
    state: {
      get: (job, key) => registry('reads job state').stateFor(module).get(job, key),
      put: (job, key, value) => {
        registry('writes job state').stateFor(module).put(job, key, value);
      },
    },
  };
};
