// The job routes' pure logic (S10 R20, R21, R22): job views from memory, the run and stop refusal reasons, the refusals thrown.
import type { JobView } from '@exile-workbench/contracts';
import type { JobRegistry, M2Job, RunRequest } from '@exile-workbench/workers';
import { RouteRefusal } from '../../http/api-error.ts';

/** What the routes read of the registry: its rows and one job by name, both from memory (CR7). */
export type JobsRegistryView = Pick<JobRegistry, 'rows' | 'find'>;

type FoundJob = NonNullable<ReturnType<JobRegistry['find']>>;

/** R20: one view per row in definition order, `last` the newest row the registry holds, no store read. */
export const jobViews = (registry: JobsRegistryView): JobView[] =>
  registry.rows().map((row) => {
    const found = registry.find(row.name);
    if (found === null) {
      // rows() and find() read one map: a row without its entry is a registry bug, never an empty view.
      throw new Error(`job "${row.name}" has a row but no registry entry`);
    }
    return { status: row, owner: found.owner, last: found.last() };
  });

/** R22: null when the run started, else the 409 reason: `job.running` or `job.<why>` of the refusal. */
export const runRefusalReason = (answer: RunRequest): string | null => {
  switch (answer.kind) {
    case 'started':
      return null;
    case 'running':
      return 'job.running';
    case 'refused':
      return `job.${answer.why}`;
  }
};

/** R22: an in-process job is never cancelled (`job.not-stoppable`), a child with no run to kill is `job.not-running`. */
export const stopRefusalReason = (job: Pick<M2Job, 'kind' | 'cancel'>): string | null => {
  if (job.kind !== 'child') {
    return 'job.not-stoppable';
  }
  return job.cancel() ? null : 'job.not-running';
};

/** R21: the job of `name`, else the 404 refusal with `details.job`. */
export const foundOrRefuse = (registry: JobsRegistryView, name: string): FoundJob => {
  const found = registry.find(name);
  if (found === null) {
    throw new RouteRefusal({ statusCode: 404, details: { job: name } });
  }
  return found;
};

/** R21: a state refusal, 409 `conflict` with `details: { job, reason }`. */
export const conflictFor = (o: { readonly job: string; readonly reason: string }): RouteRefusal =>
  new RouteRefusal({ statusCode: 409, details: { job: o.job, reason: o.reason } });
