// @layer module. S7 R8: while the daemon stops, an agent door, whose 503 is a strict door refusal, answers the S1 503
// body byte for byte, never a 500 from its schema.
import { describe, expect, it } from 'vitest';
import { installTraffic } from '../../start/traffic.ts';
import { HOST, serveAgent, TOKEN } from './agent.testing.ts';

const STOPPING_TEXT = '{"ok":false,"error":"service stopping","reason":"stopping"}';

describe('agent doors while stopping', () => {
  it('POST /v1/agent/trade/search answers 503 with the S1 body unchanged', async () => {
    const served = await serveAgent({
      before: (app) => {
        installTraffic(
          app,
          () => true,
          async () => Promise.resolve(),
        );
      },
    });
    try {
      const res = await served.app.inject({
        method: 'POST',
        url: '/v1/agent/trade/search',
        headers: { host: HOST, 'x-apt-token': TOKEN, 'content-type': 'application/json' },
        payload: '{}',
      });
      expect([res.statusCode, res.headers['content-type'], res.body]).toEqual([
        503,
        'application/json; charset=utf-8',
        STOPPING_TEXT,
      ]);
    } finally {
      await served.app.close();
    }
  });
});
