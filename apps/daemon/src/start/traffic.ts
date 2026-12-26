// The request counter of the stop path (S7 R8, S14 D-S14-12): after the guards, a request that came in before the stop is drained, one after it gets the S1 503 body, a second /shutdown { ok: true }, and an upgraded GET /bus is never counted.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Clock } from '../adapters/clock.ts';

export type Traffic = {
  /** Resolves when no request that came in before the stop still runs, or after `ms`. */
  readonly drain: (ms: number) => Promise<void>;
  /** Stops listening and ends every connection, so no request reaches Fastify's own 503 body. */
  readonly closeListener: () => void;
};

// Sent as text, as api-error.ts does: a string skips the route's serializer, so a strict 503 or a '5xx' schema cannot
// fail this body into a 500. The bytes equal JSON.stringify's, which routes without a 503 schema sent before.
const STOPPING_TEXT = '{"ok":false,"error":"service stopping","reason":"stopping"}';

const isShutdown = (request: FastifyRequest): boolean =>
  request.method === 'POST' && request.routeOptions.url === '/shutdown';

// D-S14-12: an upgraded GET /bus lives until the hub's stop closes it, so the drain never waits for it.
const isBus = (request: FastifyRequest): boolean =>
  request.method === 'GET' && request.routeOptions.url === '/bus';

// After the guards: while stopping a request gets the S1 503 body, a second /shutdown { ok: true } (R8).
export const installTraffic = (
  app: FastifyInstance,
  isStopping: () => boolean,
  sleep: Clock['sleep'],
): Traffic => {
  const counted = new WeakSet<FastifyRequest>();
  const state: { inFlight: number; idle: (() => void) | null } = { inFlight: 0, idle: null };
  const done = async (request: FastifyRequest): Promise<void> => {
    await Promise.resolve();
    if (counted.delete(request)) {
      state.inFlight -= 1;
      if (state.inFlight === 0) {
        state.idle?.();
      }
    }
  };
  app.addHook('onRequest', async (request, reply) => {
    if (!isStopping()) {
      if (!isBus(request)) {
        counted.add(request);
        state.inFlight += 1;
      }
      return undefined;
    }
    reply.header('connection', 'close');
    return isShutdown(request)
      ? reply.send({ ok: true })
      : reply.code(503).type('application/json; charset=utf-8').send(STOPPING_TEXT);
  });
  app.addHook('onResponse', done);
  app.addHook('onRequestAbort', done);
  const drain = async (ms: number): Promise<void> => {
    if (state.inFlight > 0) {
      const idle = Promise.withResolvers<undefined>();
      state.idle = () => {
        idle.resolve(undefined);
      };
      await Promise.race([idle.promise, sleep(ms)]);
    }
  };
  const closeListener = (): void => {
    if (app.server.listening) {
      app.server.close();
    }
    app.server.closeAllConnections();
  };
  return { drain, closeListener };
};
