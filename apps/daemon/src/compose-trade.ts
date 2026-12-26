// S3 X14, S8 R3, S35 R3, S43 R22: the root's one call naming the bare transport factories (own, poe.ninja, OAuth, build
// sites); the trade part is built in start/trade.ts. Split from compose.ts (max-lines).
import {
  createBuildSiteTransport,
  createNinjaTransport,
  createOAuthTransport,
  createOwnTransport,
} from '@exile-workbench/trade';
import type { TradeContext } from './define-module.ts';
import { createComposedTrade, type ComposedTradeOptions } from './start/trade.ts';

export const composeTrade = (
  options: Omit<ComposedTradeOptions, 'own' | 'ninja' | 'oauth' | 'buildSite'>,
): TradeContext =>
  createComposedTrade({
    ...options,
    own: createOwnTransport,
    ninja: createNinjaTransport,
    oauth: createOAuthTransport,
    buildSite: createBuildSiteTransport,
  });
