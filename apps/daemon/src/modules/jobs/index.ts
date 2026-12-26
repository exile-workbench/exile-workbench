// The jobs module (S10 R2, R3, R20-R22): the daemon's one job registry over the jobs store, its routes and the `workers` peer, the registry handed back to the run as `ModuleStarted.jobs` (D-S10P-6).
import { z } from 'zod';
import { SEND_ABORT } from '@exile-workbench/trade';
import { createJobRegistry, createNodeSpawn, type Spawn } from '@exile-workbench/workers';
import { defineModule, type ModuleDefinition } from '../../define-module.ts';
import { registerJobRoutes } from './routes.ts';
import { createJobsStoreAdapter } from './store-adapter.ts';

const JobsSettingsSchema = z.strictObject({});

/** The test seam: a fake child spawn in place of the node adapter. Absent in production. */
type JobsSeam = { readonly spawn?: Spawn };

/** R3: required, its register only builds the registry and adds the routes. */
export const jobsDefinition = (
  seam: JobsSeam = {},
): ModuleDefinition<z.infer<typeof JobsSettingsSchema>> => ({
  name: 'jobs',
  optional: false,
  dependsOn: ['presence'],
  settings: JobsSettingsSchema,
  register: async (ctx) => {
    const adapter = createJobsStoreAdapter(ctx.store.jobs);
    const registry = createJobRegistry({
      clock: { now: ctx.clock.monoMs, setTimer: ctx.clock.setTimer },
      wallMs: ctx.clock.nowMs,
      rng: ctx.clock.random,
      game: () => ctx.peers.game(),
      spawn: seam.spawn ?? createNodeSpawn(),
      binDir: ctx.binDir,
      history: adapter.history,
      state: adapter.state,
      stopReason: SEND_ABORT.stopped,
      log: {
        info: (fields) => {
          ctx.logger.info(fields);
        },
        warn: (fields) => {
          ctx.logger.warn(fields);
        },
        error: (fields) => {
          ctx.logger.error(fields);
        },
      },
    });
    await registerJobRoutes(ctx.routes, { registry, runsPage: adapter.runsPage });
    // S15a R1: the Run screen Jobs, both games.
    ctx.hub.screen({
      id: 'jobs',
      section: 'run',
      title: 'Jobs',
      games: ['poe1', 'poe2'],
      noData: {},
    });
    // R2: the one `workers` peer, every defined job's row in definition order.
    return { stop: registry.stopAll, jobs: registry, provides: { workers: registry.rows } };
  },
});

export const jobsModule = defineModule(jobsDefinition());
