// @layer module. S30 R1, AC2 (the /status half): /status carries PoE2's drain as today and PoE1's, with its read error, from liquidityFor.
import type { Status } from '@exile-workbench/contracts';
import { fastify } from 'fastify';
import { describe, expect, it } from 'vitest';
import type { DaemonView, LiquidityPeers, Peers } from '../../define-module.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { basePeers } from '../../module-context.testing.ts';
import { buildStatus } from './build-status.ts';
import { statusModule } from './index.ts';
import { contextOver, getStatus, m1, unused } from './status.testkit.ts';

const view = (): DaemonView => ({
  version: '0.1.0',
  revision: 'test',
  port: 17_861,
  uptimeMs: 0,
  ready: true,
  store: null,
  modules: [{ name: 'liquidity', state: 'ready', error: null }],
});

const POE2 = { backlog: 3, unreadable: 1, stuck: null } as const;
const peer = { view: unused, learnSoon: unused } as const;

const statusOver = async (peers: Partial<Peers>): Promise<Status> => {
  const app = useZodProvider(fastify());
  await statusModule.start({ ...contextOver(app, view), peers: { ...basePeers(), ...peers } }, {});
  const { status } = await getStatus(app);
  await app.close();
  return status;
};

/** The liquidity module's peers: PoE2's drain, and PoE1's with `poe1` as its status, undefined = no PoE1 store. */
const liquidityPeers = (
  poe1: NonNullable<Status['liquidityPoe1']> | undefined,
): Pick<Peers, 'liquidity' | 'liquidityFor'> => {
  const poe2 = { ...peer, status: () => POE2 };
  const peers: { readonly [G in keyof LiquidityPeers]: LiquidityPeers[G] | undefined } = {
    poe2,
    poe1: poe1 === undefined ? undefined : { ...peer, status: () => poe1 },
  };
  return { liquidity: poe2, liquidityFor: (game) => peers[game] };
};

describe('status liquidity per game', () => {
  it('/status carries liquidity as today and liquidityPoe1 from the PoE1 drain with its error, null with no PoE1 drain, no member with no liquidityFor peer, and a PoE1 drain error shows there while the module row stays ready', async () => {
    const drained = { backlog: 2, unreadable: 0, stuck: { checkId: 7, failures: 1 }, error: null };
    const good = await statusOver(liquidityPeers(drained));
    expect([good.liquidity, good.liquidityPoe1]).toEqual([POE2, drained]);

    const failing = await statusOver(liquidityPeers({ ...drained, error: 'store.read' }));
    expect([failing.liquidity, failing.liquidityPoe1]).toEqual([
      POE2,
      { ...drained, error: 'store.read' },
    ]);
    expect(failing.modules).toEqual([{ name: 'liquidity', state: 'ready', error: null }]);

    const noDrain = await statusOver(liquidityPeers(undefined));
    expect([noDrain.liquidity, noDrain.liquidityPoe1]).toEqual([POE2, null]);

    const noPeer = await statusOver({});
    expect(noPeer.liquidity).toBeNull();
    expect(Object.hasOwn(noPeer, 'liquidityPoe1')).toBe(false);
  });

  it('a throwing PoE1 read answers null and fails the liquidity row', () => {
    const fixture = m1();
    const status = buildStatus({
      daemon: () => fixture,
      config: () => fixture.config,
      session: () => fixture.session,
      store: () => fixture.store,
      bank: () => fixture.budget,
      modules: () => [],
      workers: () => fixture.workers,
      liquidity: () => POE2,
      liquidityPoe1: () => {
        throw new Error('drain broke');
      },
      game: () => fixture.game,
      violations: () => fixture.contracts.violations,
    });
    expect([status.liquidity, status.liquidityPoe1]).toEqual([POE2, null]);
    expect(status.modules).toEqual([{ name: 'liquidity', state: 'failed', error: 'drain broke' }]);
  });
});
