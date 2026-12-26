// APT's server as main's routes find it, for route tests: an emitter of 'request' with APT's own listener (static files
// and /config) on it, and a way to ask it as the renderer would. Exports aptServer, requestOf, MAIN_PORT.
import { EventEmitter } from 'node:events';
import type { EwRequest, EwResponse, EwServer } from '../src/main/ew-routes.ts';

export const MAIN_PORT = 4000;
export type Sent = {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: string;
};

export type Ask = {
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly body?: string;
  readonly headers?: Record<string, string>;
};

// APT's server as mountEw finds it: an emitter of 'request' with APT's listener (static files and /config) on it.
export type AptServer = EwServer & {
  readonly ask: (ask: Ask) => Promise<Sent>;
  /** Hands APT's listeners one request and the caller's own response. */
  readonly emit: (req: EwRequest, res: EwResponse) => void;
  readonly saw: string[];
};

export const requestOf = (ask: Ask): EwRequest => ({
  url: ask.url,
  method: ask.method,
  headers: { host: `127.0.0.1:${String(MAIN_PORT)}`, ...ask.headers },
  socket: { localPort: MAIN_PORT },
  setEncoding: () => undefined,
  [Symbol.asyncIterator]: async function* chunks() {
    yield await Promise.resolve(ask.body ?? '');
  },
});

export const aptServer = (): AptServer => {
  const emitter = new EventEmitter();
  const saw: string[] = [];
  emitter.on('request', (req: EwRequest, res: EwResponse) => {
    saw.push(req.url ?? '');
    if (req.url === '/config') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ version: '3.29.108', contents: '{"leagueId":"Standard"}' }));
    }
  });
  return {
    listeners: (event) => emitter.listeners(event),
    removeAllListeners: (event) => {
      emitter.removeAllListeners(event);
    },
    on: (event, listener) => {
      emitter.on(event, listener);
    },
    saw,
    emit: (req, res) => {
      emitter.emit('request', req, res);
    },
    ask: async (ask) =>
      new Promise((resolve) => {
        let status = 0;
        let headers: Record<string, string> = {};
        const res: EwResponse = {
          writeHead: (code, sent) => {
            status = code;
            headers = { ...sent };
          },
          end: (body) => {
            resolve({ status, headers, body });
          },
          on: () => undefined,
          writableFinished: false,
        };
        emitter.emit('request', requestOf(ask), res);
      }),
  };
};
