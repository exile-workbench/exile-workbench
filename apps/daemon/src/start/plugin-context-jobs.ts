// `ctx.jobs` of the plugin context (S48 R9, R34): a tick that throws logged with the plugin's name, and a job defined but not started by the close of the register window named in one warning.
import type { PluginJobs } from '@exile-workbench/plugin-api';
import type { JobSpec, M2Job } from '@exile-workbench/workers';
import type { FastifyBaseLogger } from 'fastify';
import type { At, Guard } from './plugin-context-guard.ts';

type JobParts = {
  readonly jobs: PluginJobs;
  readonly logger: Pick<FastifyBaseLogger, 'warn'>;
};

// R9: a job's failed tick logged with the plugin's name; the registry still counts it.
const namedSpec = (spec: JobSpec, { logger }: JobParts, at: At): JobSpec => {
  if (spec.kind === 'child') {
    return spec;
  }
  const tick = spec.tick;
  return {
    ...spec,
    tick: async (signal, trigger) => {
      try {
        return await tick(signal, trigger);
      } catch (error) {
        logger.warn({ ...at, job: spec.name, err: error }, 'plugin.job-tick-failed');
        throw error;
      }
    },
  };
};

export const jobsOf = (
  parts: JobParts,
  guard: Guard,
  at: At,
): { readonly jobs: PluginJobs; readonly warnIdle: () => void } => {
  const idle = new Set<string>();
  const define = (spec: JobSpec): M2Job => {
    const job = parts.jobs.define(namedSpec(spec, parts, at));
    if (guard.state.window) {
      idle.add(spec.name);
    }
    return {
      ...job,
      start: () => {
        idle.delete(spec.name);
        job.start();
      },
    };
  };
  return {
    jobs: { define: guard.live(define), state: parts.jobs.state },
    warnIdle: () => {
      for (const job of idle) {
        parts.logger.warn({ ...at, job }, 'plugin.job-not-started');
      }
      idle.clear();
    },
  };
};
