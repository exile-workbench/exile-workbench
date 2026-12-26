// GET /bus (S14 R11-R14, R17, R18): the Hub's WebSocket over @fastify/websocket, scoped to this plugin. Adapter: each authenticated socket becomes a BusSink of the bus core. The first frame must be the auth frame within 2000 ms; then the socket is push only, pinged every 30000 ms, 8 authenticated and 8 pending at most.
import websocket, { type WebSocket } from '@fastify/websocket';
import { ApiErrorSchema, BusAuthFrameSchema, parseJsonText } from '@exile-workbench/contracts';
import type { FastifyInstance } from 'fastify';
import { GUARD_REPLIES } from '../../http/guards.ts';
import type { Clock } from '../../adapters/clock.ts';
import type { Bus } from '../../bus.ts';
import type { DaemonView } from '../../define-module.ts';
import { tokenEquals } from '../../http/guards.ts';

const AUTH_WINDOW_MS = 2000;
const PING_MS = 30000;
const CLOSE_BOUND_MS = 1000;
const MAX_SOCKETS = 8;
const MAX_INBOUND = 1024;

const CLOSE = {
  unauthorized: [4401, 'unauthorized'],
  pushOnly: [4400, 'push only'],
  tooMany: [4429, 'too many Hub connections'],
  stopping: [1001, 'daemon stopping'],
} as const;

export type BusRouteOptions = {
  readonly bus: Pick<Bus, 'attach' | 'seq'>;
  readonly token: string;
  readonly view: () => Pick<DaemonView, 'version' | 'revision'>;
  readonly clock: Pick<Clock, 'setTimer' | 'sleep'>;
};

type Held = { readonly pending: Set<WebSocket>; readonly live: Set<WebSocket> };

/** One registered route's options and its held sockets. */
type Route = { readonly options: BusRouteOptions; readonly held: Held };

const shut = (socket: WebSocket, [code, reason]: readonly [number, string]): void => {
  socket.close(code, reason);
};

// The auth frame: a text frame BusAuthFrameSchema accepts whose token matches in constant time.
const authorized = (
  { data, isBinary }: { readonly data: unknown; readonly isBinary: boolean },
  token: string,
): boolean => {
  if (isBinary || !Buffer.isBuffer(data)) {
    return false;
  }
  const parsed = parseJsonText(data.toString('utf8'));
  const frame = parsed.ok ? BusAuthFrameSchema.safeParse(parsed.value) : null;
  return frame?.success === true && tokenEquals(frame.data.token, token);
};

// R17: a ping every 30000 ms; a socket that answered none since the previous one is terminated.
const keepAlive = (socket: WebSocket, clock: BusRouteOptions['clock']): (() => void) => {
  const state = { alive: true, cancel: (): void => undefined };
  socket.on('pong', () => {
    state.alive = true;
  });
  const tick = (): void => {
    if (!state.alive) {
      socket.terminate();
      return;
    }
    state.alive = false;
    socket.ping();
    state.cancel = clock.setTimer(PING_MS, tick);
  };
  state.cancel = clock.setTimer(PING_MS, tick);
  return () => {
    state.cancel();
  };
};

const goLive = (socket: WebSocket, id: string, { options, held }: Route): void => {
  if (held.live.size >= MAX_SOCKETS) {
    shut(socket, CLOSE.tooMany);
    return;
  }
  held.live.add(socket);
  const { version, revision } = options.view();
  socket.send(
    JSON.stringify({ type: 'hello', protocol: 1, version, revision, seq: options.bus.seq() }),
  );
  const detach = options.bus.attach({
    id,
    send: (text, flushed) => {
      socket.send(text, () => {
        flushed();
      });
    },
  });
  const stopPing = keepAlive(socket, options.clock);
  socket.on('close', () => {
    held.live.delete(socket);
    detach();
    stopPing();
  });
};

const accept = (socket: WebSocket, id: string, route: Route): void => {
  const { options, held } = route;
  if (held.pending.size >= MAX_SOCKETS) {
    shut(socket, CLOSE.tooMany);
    return;
  }
  held.pending.add(socket);
  const state = { authed: false };
  const cancel = options.clock.setTimer(AUTH_WINDOW_MS, () => {
    if (held.pending.delete(socket)) {
      shut(socket, CLOSE.unauthorized);
    }
  });
  socket.on('close', () => {
    held.pending.delete(socket);
    cancel();
  });
  socket.on('message', (data, isBinary) => {
    if (state.authed) {
      shut(socket, CLOSE.pushOnly);
      return;
    }
    held.pending.delete(socket);
    cancel();
    if (!authorized({ data, isBinary }, options.token)) {
      shut(socket, CLOSE.unauthorized);
      return;
    }
    state.authed = true;
    goLive(socket, id, route);
  });
};

const BAD_REQUEST = {
  code: 'bad_request',
  message: 'GET /bus takes a WebSocket upgrade only',
} as const;

/** Registers GET /bus; closeAll is the hub module's stop (R18). */
export const registerBusRoute = (
  app: FastifyInstance,
  options: BusRouteOptions,
): { closeAll: () => Promise<void> } => {
  const held: Held = { pending: new Set(), live: new Set() };
  const counter = { next: 0 };
  void app.register(async (scope) => {
    await scope.register(websocket, { options: { maxPayload: MAX_INBOUND } });
    // A root guard that refused the upgrade (Origin 403) ran before the plugin marked the request as an
    // upgrade, so the plugin leaves its socket open: end it here (R11, no socket after a refusal).
    scope.addHook('onResponse', async (request, reply) => {
      if (request.headers.upgrade?.toLowerCase() === 'websocket' && reply.statusCode >= 400) {
        request.raw.socket.destroy();
      }
    });
    scope.route({
      method: 'GET',
      url: '/bus',
      // A plain GET answers the 400 refusal, an upgrade 101 with no body (TS-MOD-24).
      schema: { response: { ...GUARD_REPLIES, 400: ApiErrorSchema, 500: ApiErrorSchema } },
      handler: async (_request, reply) => reply.code(400).send(BAD_REQUEST),
      wsHandler: (socket) => {
        counter.next += 1;
        accept(socket, `bus-${String(counter.next)}`, { options, held });
      },
    });
  });
  return {
    closeAll: async () => {
      const open = [...held.pending, ...held.live];
      const closed = Promise.all(
        open.map(
          async (socket) =>
            new Promise<void>((resolve) => {
              socket.once('close', () => {
                resolve();
              });
              shut(socket, CLOSE.stopping);
            }),
        ),
      );
      await Promise.race([closed, options.clock.sleep(CLOSE_BOUND_MS)]);
      for (const socket of open) {
        socket.terminate();
      }
    },
  };
};
