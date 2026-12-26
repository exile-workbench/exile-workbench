// @layer module. S7 R8: while the daemon stops, a /trade2 route, whose 5xx range is the trade error body, answers the
// S1 503 body byte for byte, never a 500 from its schema.
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createServer } from '../../http/server.ts';
import { installTraffic } from '../../start/traffic.ts';
import { registerTradeProxyRoutes } from './routes.ts';

const PORT = 17861;
const TOKEN = 'd4'.repeat(32);
const LEAGUE = 'Standard';

describe('trade-proxy while stopping', () => {
  it('POST /trade2/search answers 503 with the S1 body unchanged', async () => {
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    installTraffic(
      app,
      () => true,
      async () => Promise.resolve(),
    );
    await registerTradeProxyRoutes(app, {
      client: () => undefined,
      league: () => LEAGUE,
      rateHeaders: () => ({}),
    });
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/trade2/search/${LEAGUE}`,
        headers: {
          host: `127.0.0.1:${String(PORT)}`,
          'x-apt-token': TOKEN,
          'content-type': 'application/json',
        },
        payload: '{}',
      });
      expect([res.statusCode, res.headers['content-type'], res.body]).toEqual([
        503,
        'application/json; charset=utf-8',
        '{"ok":false,"error":"service stopping","reason":"stopping"}',
      ]);
    } finally {
      await app.close();
    }
  });
});
