// The e2e harness's HTTPS server (S32 R19): the mapped GGG host's stand-in on 127.0.0.1 port 0, its certificate made in memory per run by selfsigned (D-S32-10), answering each request from a fixed route list and recording what it got. Exports startTlsServer and its route types.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { closeServer, listenLoopback } from '@exile-workbench/config/testing';
import { generate } from 'selfsigned';

/** One answer: the status, the headers (the recorded pacing headers for a trade API route) and the body text. */
export type TlsAnswer = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
};

/** A request matches when the method is equal and the path (query included) equals `path` or matches it; the answer `RESET` ends the connection with no HTTP answer. */
export type TlsRoute = {
  readonly method: 'GET' | 'POST';
  readonly path: string | RegExp;
  readonly answer: TlsAnswer;
};

type TlsRequest = { readonly method: string; readonly path: string };

export type TlsServer = {
  readonly port: number;
  /** Every request in arrival order, matched or not. */
  readonly requests: readonly TlsRequest[];
  readonly close: () => Promise<void>;
};

const NOT_FOUND = {
  status: 404,
  headers: { 'content-type': 'text/plain' },
  body: '',
} as const satisfies TlsAnswer;

/** The answer that is no answer: the server destroys the socket (S32 R13, AC14: a request that errors before any HTTP answer). */
export const RESET: TlsAnswer = { status: 0, headers: {}, body: '' } as const;

const matches = (route: TlsRoute, method: string, path: string): boolean =>
  route.method === method &&
  (typeof route.path === 'string' ? route.path === path : route.path.test(path));

/** Starts the server on 127.0.0.1 port 0 with a certificate for `host`; an unmatched request answers 404. */
export const startTlsServer = async (
  routes: readonly TlsRoute[],
  host: string,
): Promise<TlsServer> => {
  const requests: TlsRequest[] = [];
  const pems = await generate([{ name: 'commonName', value: host }], {
    keySize: 2048,
    algorithm: 'sha256',
  });
  const answer = (req: IncomingMessage, res: ServerResponse): void => {
    req.resume();
    const method = req.method ?? '';
    const path = req.url ?? '';
    requests.push({ method, path });
    const found = routes.find((route) => matches(route, method, path))?.answer ?? NOT_FOUND;
    if (found === RESET) {
      req.socket.destroy();
      return;
    }
    res.writeHead(found.status, found.headers).end(found.body);
  };
  const server = createServer({ key: pems.private, cert: pems.cert }, answer);
  return {
    port: await listenLoopback(server),
    requests,
    close: async () => closeServer(server),
  };
};
