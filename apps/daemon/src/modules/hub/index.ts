// The hub module (S14 R1, R2, R9): serves the Hub's documents and assets, GET /hub/screens and GET /bus. Optional: a refused build listing marks it off, and /hub/ answers 404 the Hub is not built.
import { z } from 'zod';
import { defineModule } from '../../define-module.ts';
import { registerBusRoute } from './bus-route.ts';
import { openPaths, registerDocuments } from './documents.ts';
import { registerScreensRoute } from './screens-route.ts';

export const hubModule = defineModule({
  name: 'hub',
  dependsOn: [],
  optional: true,
  settings: z.strictObject({}),
  register: async (ctx) => {
    const host = ctx.hubHost;
    if (host === null) {
      throw new Error('the hub module needs its host (the token and the bus) from the root');
    }
    const build = ctx.hubBuild.ok ? ctx.hubBuild.value : null;
    if (!ctx.hubBuild.ok) {
      ctx.status.off(ctx.hubBuild.error);
    }
    registerDocuments(ctx.routes, { build, token: host.token });
    registerScreensRoute(ctx.routes, ctx.hub.screens);
    const { closeAll } = registerBusRoute(ctx.routes, {
      bus: host.bus,
      token: host.token,
      view: ctx.daemon.view,
      clock: ctx.clock,
    });
    return Promise.resolve({ stop: closeAll });
  },
});

// Reached only through this file from outside the module: the root's open set and the plugins' Hub files (compose.ts), and the bus route for its stop-order test (compose-hub.test.ts).
export { openPaths, registerBusRoute };
export { readPluginAssets, registerPluginAssets, type PluginAssets } from './plugin-assets.ts';
