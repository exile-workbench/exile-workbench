// S30 R3, R4: the learned liquidity a PoE1 run ranks by, the price route's and market-watch's: PoE1's own view, the peer read at each use, the empty view (the M1 path) with no PoE1 drain.
import type { Peers } from './define-module.ts';

export const poe1LiquidityOf =
  (peers: Pick<Peers, 'liquidityFor'>): NonNullable<Peers['liquidity']>['view'] =>
  (league, category) =>
    peers.liquidityFor?.('poe1')?.view(league, category) ?? { view: new Map() };
