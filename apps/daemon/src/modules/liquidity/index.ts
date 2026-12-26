// The liquidity module (S13a, S30 R1, R2): one drain per open store over its liquidity part and heavy reads, the view and
// learn trigger the price module reads per game, the /status part, and `daemon --rebuild liquidity` for main.ts.
import type { Game } from '@exile-workbench/contracts';
import { z } from 'zod';
import { nextMacrotask } from '../../adapters/clock.ts';
import { defineModule, type BaseContext, type LiquidityPeers } from '../../define-module.ts';
import { createDrain, type DrainLine } from './drain.ts';
import { STORE_LEARNER } from './parse-run.ts';
import { liquidityViewOf } from './view.ts';

export { runLiquidityRebuild } from './rebuild.ts';

/** Plan decision P10: no hook runs after ready, so the first drain polls it on the monotonic clock. */
const READY_POLL_MS = 100;

type DrainStore = Pick<BaseContext['store'], 'reads' | 'liquidity'>;

/** D-S30X-1: PoE2's lines stay as they are (CR19), a PoE1 line is an event of its own. */
const poe2Line = (line: DrainLine): DrainLine => line;
const poe1Line = (line: DrainLine): DrainLine => ({ ...line, event: `poe1.${line.event}` });

/** One store's drain, started after ready; `lineOf` names the game's log lines. */
const startDrain = (
  ctx: BaseContext,
  store: DrainStore,
  lineOf: (line: DrainLine) => DrainLine,
) => {
  const drain = createDrain({
    reads: store.reads,
    liquidity: store.liquidity,
    learner: STORE_LEARNER,
    yieldMacrotask: nextMacrotask,
    logger: {
      info: (line) => {
        ctx.logger.info(lineOf(line));
      },
      warn: (line) => {
        ctx.logger.warn(lineOf(line));
      },
      error: (line) => {
        ctx.logger.error(lineOf(line));
      },
    },
  });
  const stopping = new AbortController();
  // R14: the first drain starts after ready and never delays it.
  const firstDrain = (async (): Promise<void> => {
    while (!ctx.daemon.view().ready) {
      await ctx.clock.sleep(READY_POLL_MS, stopping.signal);
    }
    drain.trigger();
  })().catch(() => undefined);
  return {
    view: liquidityViewOf(store.liquidity),
    learnSoon: drain.trigger,
    status: drain.status,
    lastError: drain.lastError,
    stop: async (): Promise<void> => {
      stopping.abort(new Error('the daemon is stopping'));
      await firstDrain;
      await drain.stop();
    },
  };
};

/** S30 R1: the PoE1 drain, while its store is open. */
const startPoe1Drain = (ctx: BaseContext) => {
  const store = ctx.storeFor?.('poe1');
  return store?.ok === true ? startDrain(ctx, store.value, poe1Line) : undefined;
};

/** The PoE1 drain as its peer: the last read error is part of its status (D-S30P-4). */
const poe1PeerOf = (
  drain: ReturnType<typeof startPoe1Drain>,
): LiquidityPeers['poe1'] | undefined =>
  drain === undefined
    ? undefined
    : {
        view: drain.view,
        learnSoon: drain.learnSoon,
        status: () => ({ ...drain.status(), error: drain.lastError() }),
      };

export const liquidityModule = defineModule({
  name: 'liquidity',
  dependsOn: [],
  // A learning failure never fails the price path (CR7, plan decision P11).
  optional: true,
  settings: z.strictObject({}),
  register: async (ctx) => {
    const poe2 = startDrain(ctx, ctx.store, poe2Line);
    const poe1 = startPoe1Drain(ctx);
    const liquidity = { view: poe2.view, learnSoon: poe2.learnSoon, status: poe2.status };
    const peers: { readonly [G in Game]: LiquidityPeers[G] | undefined } = {
      poe2: liquidity,
      poe1: poe1PeerOf(poe1),
    };
    return Promise.resolve({
      provides: {
        liquidity,
        liquidityFor: (game) => peers[game],
      },
      stop: async () => {
        await poe1?.stop();
        await poe2.stop();
      },
    });
  },
});
