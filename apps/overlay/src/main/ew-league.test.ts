// @layer unit. S16 R42 (amendment of 09.12.2026): main's POST /ew/league relays the panel's switch and dismiss to the
// daemon client with the game and league only; a body that is no league action is 400 with nothing sent, and a web
// page's Origin is 403. Fake APT server and daemon client, no socket.
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { attachEwRoutes, type EwDaemon, type EwRequest, type EwResponse } from './ew-routes.ts';

const PORT = 4000;
const ANSWER = {
  kind: 'answer',
  status: 200,
  body: '{"ok":true,"game":"poe2","league":"Conquerors of Wraeclast"}',
  contentType: 'application/json',
  retryAfter: null,
  rateHeaders: {},
} as const;

const requestOf = (body: string, origin?: string): EwRequest => ({
  url: '/ew/league',
  method: 'POST',
  headers: {
    host: `127.0.0.1:${String(PORT)}`,
    ...(origin === undefined ? {} : { origin }),
  },
  socket: { localPort: PORT },
  setEncoding: () => undefined,
  [Symbol.asyncIterator]: async function* chunks() {
    yield await Promise.resolve(body);
  },
});

const rig = () => {
  const emitter = new EventEmitter();
  const sent: { readonly action: string; readonly body: string }[] = [];
  const daemon: EwDaemon = {
    kind: 'running',
    client: {
      price: async () => Promise.resolve(ANSWER),
      status: async () => Promise.resolve(ANSWER),
      league: async (action, body) => {
        sent.push({ action, body });
        return Promise.resolve(ANSWER);
      },
    },
  };
  attachEwRoutes(
    {
      listeners: (event) => emitter.listeners(event),
      removeAllListeners: (event) => {
        emitter.removeAllListeners(event);
      },
      on: (event, listener) => {
        emitter.on(event, listener);
      },
    },
    { daemon: async () => Promise.resolve(daemon), log: () => undefined },
  );
  const ask = async (body: string, origin?: string): Promise<number> =>
    new Promise((resolve) => {
      const status = { code: 0 };
      const res: EwResponse = {
        writeHead: (code) => {
          status.code = code;
        },
        end: () => {
          resolve(status.code);
        },
        on: () => undefined,
        writableFinished: false,
      };
      emitter.emit('request', requestOf(body, origin), res);
    });
  return { ask, sent };
};

describe('POST /ew/league', () => {
  it('relays switch and dismiss with only game and league; a bad body is 400 and a foreign Origin 403, nothing sent', async () => {
    const { ask, sent } = rig();
    const action = (a: string) =>
      JSON.stringify({ action: a, game: 'poe2', league: 'Conquerors of Wraeclast' });

    const statuses = [
      await ask(action('switch')),
      await ask(action('dismiss')),
      await ask(action('delete')),
      await ask('{"action":"switch","game":"poe2","league":"X","token":"t"}'),
      await ask(action('switch'), 'http://evil.example'),
    ];

    expect(statuses).toEqual([200, 200, 400, 400, 403]);
    expect(sent).toEqual([
      { action: 'switch', body: '{"game":"poe2","league":"Conquerors of Wraeclast"}' },
      { action: 'dismiss', body: '{"game":"poe2","league":"Conquerors of Wraeclast"}' },
    ]);
  });
});
