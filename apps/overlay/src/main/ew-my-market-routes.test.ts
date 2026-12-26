// @layer module. S20 R30, AC23: main's /ew/my-market reads reach the daemon's two stored-row routes for PoE2 with the token, any other query, method or page is refused with nothing sent, and no trade route is ever asked.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aptServer, type AptServer, type Ask } from '../../test/apt-server.ts';
import { clientOnFake } from '../../test/fake-daemon-client.ts';
import { startFakeDaemon, type FakeDaemon } from '../../test/fake-daemon.ts';
import { attachEwRoutes } from './ew-routes.ts';

const QUERY = 'game=poe2&league=Rise%20of%20the%20Abyssal';

describe('ew my market routes', () => {
  let fake: FakeDaemon;
  let stop: () => Promise<void>;
  let server: AptServer;
  let reached: string[];

  beforeEach(async () => {
    reached = [];
    // Any path is answered, so a request to a trade route would be seen here.
    const any = (request: { readonly method: string; readonly path: string }) => {
      reached.push(`${request.method} ${request.path}`);
      return { status: 200, body: `{"path":"${request.path}"}` };
    };
    fake = await startFakeDaemon({ 'GET *': any, 'POST *': any });
    const { client, close } = clientOnFake(fake);
    stop = close;
    server = aptServer();
    attachEwRoutes(server, {
      daemon: async () => Promise.resolve({ kind: 'running', client }),
      log: () => undefined,
    });
  });
  afterEach(async () => {
    await stop();
  });

  it('the two reads reach only the stored PoE2 rows and their names, the token never in an answer', async () => {
    const rows = await server.ask({ method: 'GET', url: `/ew/my-market?${QUERY}` });
    const items = await server.ask({ method: 'GET', url: `/ew/my-market/items?${QUERY}` });

    expect(reached).toEqual([`GET /my-market?${QUERY}`, `GET /hub/data/my-market/items?${QUERY}`]);
    expect([rows.status, items.status]).toEqual([200, 200]);
    expect(rows.body).toBe(`{"path":"/my-market?${QUERY}"}`);
    expect(JSON.stringify([rows, items])).not.toContain(fake.token);
  });

  it('a query without a league, with another game or key, a POST, another path and a foreign page send nothing', async () => {
    const asks = [
      { method: 'GET', url: '/ew/my-market' },
      { method: 'GET', url: '/ew/my-market?game=poe2&league=..' },
      { method: 'GET', url: '/ew/my-market?game=poe1&league=Standard' },
      { method: 'GET', url: `/ew/my-market?${QUERY}&limit=1` },
      { method: 'POST', url: `/ew/my-market?${QUERY}`, body: '{}' },
      { method: 'GET', url: `/ew/my-market/other?${QUERY}` },
      {
        method: 'GET',
        url: `/ew/my-market?${QUERY}`,
        headers: { origin: 'http://evil.example' },
      },
    ] as const satisfies readonly Ask[];
    const statuses: number[] = [];
    for (const ask of asks) {
      statuses.push((await server.ask(ask)).status);
    }

    expect(statuses).toEqual([400, 400, 400, 400, 405, 404, 403]);
    expect(reached).toEqual([]);
  });
});
