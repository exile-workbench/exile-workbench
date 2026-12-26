// createServer: the daemon's Fastify instance with the Host, Origin and token guards installed before any route can be added.
import { fastify } from 'fastify';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { apiErrorHandler, apiNotFoundHandler } from './api-error.ts';
import { createGuards } from './guards.ts';
import { createRouterRefusals } from './router-refusal.ts';
import { useZodProvider } from './zod-provider.ts';

export type ServerOptions = {
  // The port clients name in Host. 0 = the port the server is bound to, known after listen.
  readonly port: number;
  readonly token: string;
  readonly logger: FastifyBaseLogger;
  // S14 R6: the Hub's routes open without a token, by method and route url. Absent = only GET /status.
  readonly open?: (method: string, routeUrl: string | undefined) => boolean;
};

const NONE_OPEN = (): boolean => false;

// Fastify's default, kept on purpose: the param routes are /trade2/{search,exchange}/:league (equal to the configured
// league, a GGG league name far below it) and /trade2/data/:name (stats or items). Fetch ids go through a wildcard.
const MAX_PARAM_LENGTH = 100;

const boundPort = (app: FastifyInstance): number | null => {
  const address = app.server.address();
  return typeof address === 'object' && address !== null ? address.port : null;
};

export const createServer = (options: ServerOptions): FastifyInstance => {
  // The router's refusals answer here, not through frameworkErrors: that path logs the raw path as `incoming request`.
  const refusals = createRouterRefusals(options.logger);
  const app = fastify({
    loggerInstance: options.logger,
    // A HEAD twin of GET /status would be a second open route: none is made.
    exposeHeadRoutes: false,
    routerOptions: {
      maxParamLength: MAX_PARAM_LENGTH,
      onBadUrl: refusals.onBadUrl,
      onMaxParamLength: refusals.onMaxParamLength,
    },
  });
  app.addHook('onRoute', (route) => {
    refusals.learn(route.url);
  });
  useZodProvider(app);
  app.setErrorHandler(apiErrorHandler);
  app.setNotFoundHandler(apiNotFoundHandler);
  const port = (): number | null => (options.port === 0 ? boundPort(app) : options.port);
  // Root-level hooks run for every route registered later, in plugins too, and for the 404 handler.
  for (const guard of createGuards({
    token: options.token,
    port,
    open: options.open ?? NONE_OPEN,
  })) {
    app.addHook('onRequest', guard);
  }
  return app;
};
