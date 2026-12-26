// The ninja-poe1 module (S23 R25, R26, R30): the PoE1 dense overview job over the bank, the PoE1 store and archive, the
// dense route and the `ninjaPoe1` peer. Off (nothing sent, no route) while the PoE1 file did not open.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BankRequest, Grant } from '@exile-workbench/trade';
import { defineModule, type GameView, type Peers } from '../../define-module.ts';
import { NINJA_POE1_JOB_SPEC, createNinjaPoe1Job } from './job.ts';
import { registerDenseRoute } from './route.ts';
import { createPoe1PassStore } from './store-pass.ts';

/** The bank's acquire read per call: absent (no bank) is the refusal `stopped` (as the ninja module's; modules share no code). */
const acquireOf =
  (peers: Peers) =>
  async (req: BankRequest, signal: AbortSignal): Promise<Grant> =>
    peers.bankAcquire === undefined
      ? Promise.resolve({ kind: 'stopped' })
      : peers.bankAcquire(req, signal);

/** R25: only a report that PoE1 runs counts; unknown is not running. */
const poe1Running = (game: GameView): boolean => game.running === true && game.game === 'poe1';

export const ninjaPoe1Module = defineModule({
  name: 'ninja-poe1',
  optional: true,
  dependsOn: ['bank', 'presence', 'jobs', 'ninja'],
  settings: z.strictObject({ enabled: z.boolean().default(true) }),
  register: async (ctx) => {
    const store = ctx.storeFor?.('poe1');
    if (store?.ok !== true) {
      ctx.status.off('the PoE1 store did not open');
      return {};
    }
    const league = () => ctx.leagueOf?.('poe1') ?? null;
    const log = {
      info: (fields: Readonly<Record<string, unknown>>) => {
        ctx.logger.info(fields);
      },
      warn: (fields: Readonly<Record<string, unknown>>) => {
        ctx.logger.warn(fields);
      },
    };
    const passes = createPoe1PassStore({ store: store.value.ninja, logger: log });
    const { enabled } = ctx.settings;
    const { job, asked } = createNinjaPoe1Job(
      {
        clock: { now: ctx.clock.monoMs, setTimer: ctx.clock.setTimer },
        wallMs: ctx.clock.nowMs,
        league,
        poe1Running: () => poe1Running(ctx.peers.game()),
        acquire: acquireOf(ctx.peers),
        observe: (o) => ctx.peers.bankObserve?.(o),
        transport: ctx.trade.ninja,
        archive: store.value.archive,
        passes,
        newId: randomUUID,
        logger: log,
      },
      (tick) =>
        ctx.jobs.define({
          ...NINJA_POE1_JOB_SPEC,
          kind: 'in-process',
          enabled: () => enabled,
          tick,
        }),
    );
    await registerDenseRoute(ctx.routes, { league, asked });
    job.start();
    return {
      stop: job.stop,
      provides: {
        ninjaPoe1: {
          latest: passes.latest,
          priors: passes.priors,
          asked,
          passAgeMs: () => {
            const current = league();
            const stored = current === null ? null : passes.latest(current);
            return stored === null ? null : Math.max(0, ctx.clock.nowMs() - stored.ts);
          },
        },
      },
    };
  },
});

// The e2e test stores a pass through the production row builder (outside-only-through-index).
export { poe1PassRow } from './store-pass.ts';
