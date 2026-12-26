// @layer module. S32 R10, AC9: the extension's own origin, with the token, reaches a token route; any other extension id, a trailing slash, an upper-cased id and null are 403 before the body is read; the token check is unchanged; no answer carries an access-control header.
import { EXTENSION_ID } from '@exile-workbench/contracts/browser-ext';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from './server.ts';

const PORT = 17860;
const TOKEN = 'b2'.repeat(32);
const EXTENSION = `chrome-extension://${EXTENSION_ID}`;

const serverWithRoutes = (): { app: FastifyInstance; bodiesRead: () => number } => {
  const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
  const read = { count: 0 };
  app.addHook('preParsing', async (_request, _reply, payload) => {
    read.count += 1;
    return payload;
  });
  app.get('/bank/identities', () => ({ ok: true }));
  app.post('/bank/observe', () => ({ ok: true }));
  return { app, bodiesRead: () => read.count };
};

const headers = (origin: string | null, token: string | null): Record<string, string> => ({
  host: `127.0.0.1:${String(PORT)}`,
  ...(origin === null ? {} : { origin }),
  ...(token === null ? {} : { 'x-apt-token': token }),
});

const accessControl = (raw: Readonly<Record<string, unknown>>): readonly string[] =>
  Object.keys(raw).filter((name) => name.toLowerCase().startsWith('access-control-'));

describe('extension origin', () => {
  const opened: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (app) => app.close()));
  });
  const open = (): ReturnType<typeof serverWithRoutes> => {
    const server = serverWithRoutes();
    opened.push(server.app);
    return server;
  };

  it('the extension origin with the token gets 200 on GET /bank/identities; another id, a trailing slash, the id upper-cased and null get 403 with no body read; the extension origin with no token gets 401; no answer carries an access-control header', async () => {
    const { app, bodiesRead } = open();
    const ok = await app.inject({
      method: 'GET',
      url: '/bank/identities',
      headers: headers(EXTENSION, TOKEN),
    });
    expect(ok.statusCode).toBe(200);
    expect(accessControl(ok.headers)).toEqual([]);

    const readBefore = bodiesRead();
    for (const origin of [
      `chrome-extension://${'a'.repeat(32)}`,
      `${EXTENSION}/`,
      `chrome-extension://${EXTENSION_ID.toUpperCase()}`,
      'null',
    ]) {
      const refused = await app.inject({
        method: 'POST',
        url: '/bank/observe',
        headers: { ...headers(origin, TOKEN), 'content-type': 'application/json' },
        payload: '{"family":"search"}',
      });
      expect(refused.statusCode, origin).toBe(403);
      expect(accessControl(refused.headers), origin).toEqual([]);
    }
    expect(bodiesRead()).toBe(readBefore);

    const noToken = await app.inject({
      method: 'GET',
      url: '/bank/identities',
      headers: headers(EXTENSION, null),
    });
    expect(noToken.statusCode).toBe(401);
    expect(accessControl(noToken.headers)).toEqual([]);

    const wrongToken = await app.inject({
      method: 'GET',
      url: '/bank/identities',
      headers: headers(EXTENSION, 'c3'.repeat(32)),
    });
    expect(wrongToken.statusCode).toBe(401);
  });
});
