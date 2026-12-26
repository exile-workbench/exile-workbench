// The trade-proxy module (S6 R24, S22 R10): the overlay's /trade2 routes and APT's /trade routes over each game's client. Wiring only: trade logic is S3's.
import { z } from 'zod';
import { defineModule } from '../../define-module.ts';
import { registerPoe1TradeRoutes, registerTradeProxyRoutes } from './routes.ts';

export const tradeProxyModule = defineModule({
  name: 'trade-proxy',
  dependsOn: ['trade'],
  optional: false,
  settings: z.strictObject({}),
  // No init that can fail: the facade and the league are read at each request.
  register: async (ctx) => {
    await registerTradeProxyRoutes(ctx.routes, {
      client: () => ctx.peers.trade2,
      league: ctx.poe2League,
      rateHeaders: (family) => ctx.peers.tradeRateHeaders?.(family) ?? {},
    });
    await registerPoe1TradeRoutes(ctx.routes, {
      client: () => ctx.peers.tradeFor?.('poe1'),
      league: () => ctx.leagueOf?.('poe1') ?? null,
      rateHeaders: (family) => ctx.peers.tradeRateHeaders?.(family) ?? {},
    });
    return {};
  },
});
