// @layer unit. S21 R9, AC30, AC33: main forwards the renderer's x-ew-ask to the daemon client only when it is one value
// passing AskIdSchema, drops any other with no other change, and its arrival log line never holds the ask id. Fake server,
// request and client: no socket.
import { describe, expect, it } from 'vitest';
import type { PriceFrom } from './daemon-client/client.ts';
import { attachEwRoutes, type EwRequest, type EwResponse, type EwServer } from './ew-routes.ts';

const ASK = '0123456789abcdef';
const PORT = 4000;
const ANSWER = '{"ok":true,"kind":"ok","shown":{"price":3,"unit":"exalted"}}';
const BODY = '{"game":"poe2","itemText":"Rarity: Rare","unit":"exalted"}';

type Listener = (req: EwRequest, res: EwResponse) => void;

const rig = () => {
  const listeners: Listener[] = [];
  const server: EwServer = {
    listeners: () => [],
    removeAllListeners: () => undefined,
    on: (_event, listener) => {
      listeners.push(listener);
    },
  };
  const asks: (string | null | undefined)[] = [];
  const lines: string[] = [];
  attachEwRoutes(server, {
    daemon: async () =>
      Promise.resolve({
        kind: 'running',
        client: {
          price: async (_body: string, from?: PriceFrom) => {
            asks.push(from?.ask);
            return Promise.resolve({
              kind: 'answer',
              status: 200,
              body: ANSWER,
              contentType: 'application/json',
              retryAfter: null,
              rateHeaders: {},
            });
          },
          status: async () => Promise.reject(new Error('status not asked')),
        },
      }),
    log: (line) => {
      lines.push(line);
    },
  });
  const price = async (ask: string | readonly string[] | null) =>
    new Promise<{ readonly status: number; readonly body: string }>((resolve) => {
      let status = 0;
      const req: EwRequest = {
        url: '/ew/price',
        method: 'POST',
        headers: {
          host: `127.0.0.1:${String(PORT)}`,
          origin: `http://127.0.0.1:${String(PORT)}`,
          'content-type': 'application/json',
          ...(ask === null ? {} : { 'x-ew-ask': typeof ask === 'string' ? ask : [...ask] }),
        },
        socket: { localPort: PORT },
        setEncoding: () => undefined,
        [Symbol.asyncIterator]: async function* chunks() {
          yield await Promise.resolve(BODY);
        },
      };
      const res: EwResponse = {
        writeHead: (code) => {
          status = code;
        },
        end: (body) => {
          resolve({ status, body });
        },
        on: () => undefined,
        writableFinished: false,
      };
      for (const listener of listeners) {
        listener(req, res);
      }
    });
  return { price, asks, lines };
};

describe('ew routes ask id', () => {
  it('a valid x-ew-ask reaches the client, none is sent without it, and no log line holds the ask id', async () => {
    const r = rig();
    const asked = await r.price(ASK);
    const bare = await r.price(null);

    expect([asked, bare]).toEqual([
      { status: 200, body: ANSWER },
      { status: 200, body: ANSWER },
    ]);
    expect(r.asks).toEqual([ASK, null]);
    expect(r.lines.some((line) => line.startsWith('ew: price ask caller='))).toBe(true);
    expect(r.lines.join('\n')).not.toContain(ASK);
  });

  it('a 15-character, an upper-case, a repeated or an array x-ew-ask is dropped and the answer is as without one', async () => {
    const r = rig();
    const bare = await r.price(null);
    const sent = [
      await r.price(ASK.slice(1)),
      await r.price(ASK.toUpperCase()),
      // node:http joins a repeated x- header into one value, `a, b`.
      await r.price(`${ASK}, ${ASK}`),
      await r.price([ASK, ASK]),
    ];

    expect(sent).toEqual([bare, bare, bare, bare]);
    expect(r.asks).toEqual([null, null, null, null, null]);
  });
});
