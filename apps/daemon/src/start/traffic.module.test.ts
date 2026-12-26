// @layer module. S7 R8: while the daemon stops, a request past the guards answers 503 with the S1 body byte for byte,
// on a route with a strict 503 and on one with none (an agent door: agent/stopping.module.test.ts; /trade2/*:
// trade-proxy/routes.test.ts; the second /shutdown: test/shutdown.test.ts).
import { ApiErrorSchema } from '@exile-workbench/contracts';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GUARD_REPLIES } from '../http/guards.ts';
import { createServer } from '../http/server.ts';
import { installTraffic } from './traffic.ts';

const PORT = 17861;
const TOKEN = 'c3'.repeat(32);
const STOPPING_TEXT = '{"ok":false,"error":"service stopping","reason":"stopping"}';
const JSON_TYPE = 'application/json; charset=utf-8';

describe('traffic while stopping', () => {
  it('a route with a strict 503 and a route with none answer the S1 body unchanged', async () => {
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    installTraffic(
      app,
      () => true,
      async () => Promise.resolve(),
    );
    app.get(
      '/strict503',
      {
        schema: {
          response: {
            ...GUARD_REPLIES,
            200: z.strictObject({}),
            503: ApiErrorSchema,
            500: ApiErrorSchema,
          },
        },
      },
      () => ({}),
    );
    app.get(
      '/no503',
      { schema: { response: { ...GUARD_REPLIES, 500: ApiErrorSchema } } },
      () => ({}),
    );
    try {
      for (const url of ['/strict503', '/no503']) {
        const res = await app.inject({
          method: 'GET',
          url,
          headers: { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN },
        });
        expect([url, res.statusCode, res.headers['content-type'], res.body]).toEqual([
          url,
          503,
          JSON_TYPE,
          STOPPING_TEXT,
        ]);
      }
    } finally {
      await app.close();
    }
  });
});
