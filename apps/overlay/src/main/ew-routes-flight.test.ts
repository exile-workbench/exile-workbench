// @layer unit. attachEwRoutes counts the /ew/price asks between arrival and answer, so the auto-switch never
// cuts a price check off; a /ew/status read never counts. Fake APT server and daemon client, no socket.
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { attachEwRoutes, type EwDaemon, type EwRequest, type EwResponse } from './ew-routes.ts';

const PORT = 4000;
const ANSWER = {
  kind: 'answer',
  status: 200,
  body: '{"ok":true}',
  contentType: 'application/json',
  retryAfter: null,
  rateHeaders: {},
} as const;

const requestOf = (method: 'GET' | 'POST', url: string): EwRequest => ({
  url,
  method,
  headers: { host: `127.0.0.1:${String(PORT)}` },
  socket: { localPort: PORT },
  setEncoding: () => undefined,
  [Symbol.asyncIterator]: async function* chunks() {
    yield await Promise.resolve('{"game":"poe1","itemText":"Rarity: Rare","unit":"chaos"}');
  },
});

/** APT's server as an emitter; `ask` resolves with the status main sent. */
const serverOf = () => {
  const emitter = new EventEmitter();
  return {
    listeners: (event: 'request') => emitter.listeners(event),
    removeAllListeners: (event: 'request') => {
      emitter.removeAllListeners(event);
    },
    on: (event: 'request', listener: (req: EwRequest, res: EwResponse) => void) => {
      emitter.on(event, listener);
    },
    ask: async (method: 'GET' | 'POST', url: string): Promise<number> =>
      new Promise((resolve) => {
        const sent = { status: 0 };
        const res: EwResponse = {
          writeHead: (code) => {
            sent.status = code;
          },
          end: () => {
            resolve(sent.status);
          },
          on: () => undefined,
          writableFinished: false,
        };
        emitter.emit('request', requestOf(method, url), res);
      }),
  };
};

describe('price asks in flight', () => {
  it('asking() is true from a /ew/price arrival until its answer is sent, and a /ew/status read never counts', async () => {
    const server = serverOf();
    const held = Promise.withResolvers<undefined>();
    const arrived = Promise.withResolvers<undefined>();
    const daemon: EwDaemon = {
      kind: 'running',
      client: {
        price: async () => {
          arrived.resolve(undefined);
          await held.promise;
          return ANSWER;
        },
        status: async () => Promise.resolve(ANSWER),
      },
    };
    const routes = attachEwRoutes(server, {
      daemon: async () => Promise.resolve(daemon),
      log: () => undefined,
    });

    const before = routes.asking();
    const status = await server.ask('GET', '/ew/status');
    const afterStatus = routes.asking();
    const price = server.ask('POST', '/ew/price');
    await arrived.promise;
    const during = routes.asking();
    held.resolve(undefined);
    const priced = await price;

    expect([before, status, afterStatus, during, priced, routes.asking()]).toEqual([
      false,
      200,
      false,
      true,
      200,
      false,
    ]);
    // D1 review W1: the answered count grows by the /ew/price answer only, so the poll can hold off after it.
    expect(routes.answered()).toBe(1);
  });
});
