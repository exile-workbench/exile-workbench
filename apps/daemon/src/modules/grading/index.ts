// The grading module (S18 R1, R2, S30 R6): defines the grading child job of each open game in the jobs registry; nothing on a live path imports the worker it starts.
import { defineModule } from '../../define-module.ts';
import { gradingJobSpec, poe1GradingJobSpec } from './grading-job.ts';
import { GradingSettingsSchema } from './settings.ts';
import { gradingWorkerPaths } from './worker-paths.ts';

// The bundle build defines EW_BUILD (tsdown.config.ts), a source run has none (as main.ts).
declare const EW_BUILD: { readonly version: string; readonly revision: string } | undefined;

export const gradingModule = defineModule({
  name: 'grading',
  dependsOn: ['jobs'],
  optional: true,
  settings: GradingSettingsSchema,
  register: async (ctx) => {
    const { enabled } = ctx.settings;
    const shared = {
      dataDir: ctx.dataDir,
      paths: gradingWorkerPaths({ built: typeof EW_BUILD !== 'undefined', binDir: ctx.binDir }),
      execPath: process.execPath,
      enabled: () => enabled,
    } as const;
    const specs = [gradingJobSpec({ ...shared, league: ctx.poe2League })];
    if (ctx.storeFor?.('poe1').ok === true) {
      specs.push(poe1GradingJobSpec({ ...shared, league: () => ctx.leagueOf?.('poe1') ?? null }));
    }
    // Each job starts with its own define: a throw of the second never leaves grading-poe2 unstarted.
    const jobs = specs.map((spec) => {
      const job = ctx.jobs.define(spec);
      job.start();
      return job;
    });
    return Promise.resolve({
      stop: async () => {
        await Promise.all(jobs.map(async (job) => job.stop()));
      },
    });
  },
});
