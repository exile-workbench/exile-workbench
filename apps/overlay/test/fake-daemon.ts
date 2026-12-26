// A fake daemon on a loopback socket for the overlay's module and e2e tests (S6 X33, S7 R5): handlers keyed "<METHOD> <path>" or "<METHOD> <prefix>*", every route but GET /status behind X-APT-Token.
import { randomBytes } from 'node:crypto';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { listenForPage } from '../src/main/page-port.ts';

export type FakeRequest = {
  readonly method: string;
  /** The path with its query, as sent. */
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
  /** Resolves when the caller hangs up before the answer is written (the daemon's `gone`). */
  readonly hungUp: Promise<void>;
};

export type FakeReply = {
  readonly status: number;
  readonly body: string;
  readonly headers?: Readonly<Record<string, string>>;
};

export type FakeHandler = (request: FakeRequest) => FakeReply | Promise<FakeReply>;

export type FakeDaemon = {
  readonly port: number;
  /** The token the fake checks, 64 lower-case hex as the daemon's file holds (X42). */
  readonly token: string;
  readonly close: () => Promise<void>;
};

const UNAUTHORIZED = '{"ok":false,"error":"missing or wrong X-APT-Token"}';
const NOT_FOUND = '{"ok":false,"error":"not found"}';

const readBody = async (request: IncomingMessage): Promise<string> => {
  request.setEncoding('utf8');
  let text = '';
  for await (const chunk of request) {
    text += String(chunk);
  }
  return text;
};

/** A key ending in `*` ("GET /trade2/fetch/*") answers every route it prefixes; an exact key wins over it. */
const prefixHandler = (
  handlers: Readonly<Record<string, FakeHandler>>,
  route: string,
): FakeHandler | undefined =>
  Object.entries(handlers).find(
    ([key]) => key.endsWith('*') && route.startsWith(key.slice(0, -1)),
  )?.[1];

/** Resolves when the response closes before it was written: the caller hung up. */
const hungUpOf = async (response: ServerResponse): Promise<void> =>
  new Promise<void>((resolve) => {
    response.on('close', () => {
      if (!response.writableFinished) {
        resolve();
      }
    });
  });

/** Starts the fake on 127.0.0.1 and an OS-chosen port; a route with no handler answers 404. */
export const startFakeDaemon = async (
  handlers: Readonly<Record<string, FakeHandler>>,
): Promise<FakeDaemon> => {
  const token = randomBytes(32).toString('hex');
  const answer = async (request: IncomingMessage, hungUp: Promise<void>): Promise<FakeReply> => {
    const method = request.method ?? 'GET';
    const path = request.url ?? '/';
    const route = `${method} ${path.split('?')[0] ?? path}`;
    const body = await readBody(request);
    if (route !== 'GET /status' && request.headers['x-apt-token'] !== token) {
      return { status: 401, body: UNAUTHORIZED };
    }
    const handler = handlers[route] ?? prefixHandler(handlers, route);
    return handler
      ? handler({ method, path, headers: request.headers, body, hungUp })
      : { status: 404, body: NOT_FOUND };
  };
  const server = createServer((request, response) => {
    answer(request, hungUpOf(response)).then(
      (reply) => {
        response.writeHead(reply.status, {
          'content-type': 'application/json',
          ...reply.headers,
        });
        response.end(reply.body);
      },
      (error: unknown) => {
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ ok: false, error: String(error) }));
      },
    );
  });
  // Node's fetch refuses some ports as Chromium does: on one of them no ask of the overlay would ever arrive.
  const port = await listenForPage(server, { port: 0, host: '127.0.0.1' }, (error) => {
    throw error;
  });
  return {
    port,
    token,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    },
  };
};
