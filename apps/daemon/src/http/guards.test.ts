// @layer module. The Host, Origin and token guards of createServer: what reaches a route and what is refused before it.
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { allowedOrigins, createGuards, GUARD_REPLIES } from './guards.ts';
import { createServer } from './server.ts';

const PORT = 17860;
const TOKEN = 'a1'.repeat(32);
const UNAUTHORIZED = { ok: false, error: 'missing or wrong X-APT-Token' } as const;

const silentLogger = (): pino.Logger => pino({ level: 'silent' });

const serverWithRoutes = (port: number): FastifyInstance => {
  const app = createServer({ port, token: TOKEN, logger: silentLogger() });
  // Routes registered after createServer returned: the hooks must already guard them.
  app.get('/status', () => ({ ok: true }));
  app.post('/shutdown', () => ({ ok: true }));
  return app;
};

const host = (value: string): Readonly<Record<string, string>> => ({ host: value });

describe('guards', () => {
  const opened: FastifyInstance[] = [];
  const open = (port = PORT): FastifyInstance => {
    const app = serverWithRoutes(port);
    opened.push(app);
    return app;
  };
  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (app) => app.close()));
  });

  it('a foreign Host is 421, a foreign Origin 403, an open /status 200', async () => {
    const app = open();
    const foreignHost = await app.inject({
      method: 'GET',
      url: '/status',
      headers: host(`example.com:${String(PORT)}`),
    });
    const foreignOrigin = await app.inject({
      method: 'GET',
      url: '/status',
      headers: { ...host(`127.0.0.1:${String(PORT)}`), origin: 'http://evil.example' },
    });
    const openStatus = await app.inject({
      method: 'GET',
      url: '/status',
      headers: host(`127.0.0.1:${String(PORT)}`),
    });

    expect(foreignHost.statusCode).toBe(421);
    expect(foreignOrigin.statusCode).toBe(403);
    expect(openStatus.statusCode).toBe(200);
    expect(openStatus.json()).toEqual({ ok: true });
  });

  it.each([`127.0.0.1:${String(PORT)}`, `localhost:${String(PORT)}`, `LOCALHOST:${String(PORT)}`])(
    'Host %s passes',
    async (value) => {
      const res = await open().inject({ method: 'GET', url: '/status', headers: host(value) });
      expect(res.statusCode).toBe(200);
    },
  );

  it.each([
    '127.0.0.1',
    'localhost',
    `127.0.0.1:${String(PORT + 1)}`,
    `127.0.0.1:0${String(PORT)}`,
    `localhost.:${String(PORT)}`,
    `127.0.0.1.evil.example:${String(PORT)}`,
    `evil.example:${String(PORT)}`,
    `[::1]:${String(PORT)}`,
    `localhost:${String(PORT)}:${String(PORT)}`,
    ` localhost:${String(PORT)}`,
    '',
  ])('Host %j is 421, before the token check', async (value) => {
    const res = await open().inject({ method: 'POST', url: '/shutdown', headers: host(value) });
    expect(res.statusCode).toBe(421);
  });

  // S14 R6 opened the list to the two Hub origins on the bound port (the origin guard case below).
  it.each(['null', '', 'http://127.0.0.1:17861', 'http://evil.example'])(
    'Origin %j is 403, even with the token',
    async (origin) => {
      const res = await open().inject({
        method: 'POST',
        url: '/shutdown',
        headers: { ...host(`127.0.0.1:${String(PORT)}`), origin, 'x-apt-token': TOKEN },
      });
      expect(res.statusCode).toBe(403);
    },
  );

  it('a route without the token is 401 with the S1 text, with the token 200', async () => {
    const app = open();
    const base = host(`localhost:${String(PORT)}`);
    const missing = await app.inject({ method: 'POST', url: '/shutdown', headers: base });
    const wrong = await app.inject({
      method: 'POST',
      url: '/shutdown',
      headers: { ...base, 'x-apt-token': 'b2'.repeat(32) },
    });
    const short = await app.inject({
      method: 'POST',
      url: '/shutdown',
      headers: { ...base, 'x-apt-token': TOKEN.slice(0, 63) },
    });
    const upper = await app.inject({
      method: 'POST',
      url: '/shutdown',
      headers: { ...base, 'x-apt-token': TOKEN.toUpperCase() },
    });
    const right = await app.inject({
      method: 'POST',
      url: '/shutdown',
      headers: { ...base, 'x-apt-token': TOKEN },
    });

    for (const res of [missing, wrong, short, upper]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(UNAUTHORIZED);
    }
    expect(right.statusCode).toBe(200);
  });

  it('the token in a query string or twice in the header is refused', async () => {
    const app = open();
    const base = host(`127.0.0.1:${String(PORT)}`);
    const query = await app.inject({
      method: 'POST',
      url: `/shutdown?x-apt-token=${TOKEN}`,
      headers: base,
    });
    const twice = await app.inject({
      method: 'POST',
      url: '/shutdown',
      headers: { ...base, 'x-apt-token': [TOKEN, TOKEN] },
    });
    expect(query.statusCode).toBe(401);
    expect(twice.statusCode).toBe(401);
  });

  it('the token is checked before the body is read', async () => {
    const res = await open().inject({
      method: 'POST',
      url: '/shutdown',
      headers: { ...host(`127.0.0.1:${String(PORT)}`), 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(res.statusCode).toBe(401);
  });

  it('only GET /status is open: HEAD, a trailing slash, an unknown path and a plugin route need the token', async () => {
    const app = open();
    await app.register((child, _opts, done) => {
      child.get('/later', () => ({ ok: true }));
      done();
    });
    const base = host(`127.0.0.1:${String(PORT)}`);
    const cases = [
      { method: 'HEAD', url: '/status' },
      { method: 'POST', url: '/status' },
      { method: 'GET', url: '/status/' },
      { method: 'GET', url: '/STATUS' },
      { method: 'GET', url: '/nowhere' },
      { method: 'GET', url: '/later' },
    ] as const;
    const results = await Promise.all(
      cases.map(async ({ method, url }) => app.inject({ method, url, headers: base })),
    );
    expect(results.map((res) => res.statusCode)).toEqual([401, 401, 401, 401, 401, 401]);
    const withToken = await app.inject({
      method: 'GET',
      url: '/later',
      headers: { ...base, 'x-apt-token': TOKEN },
    });
    expect(withToken.statusCode).toBe(200);
  });

  it('port 0 refuses every Host until the server is bound, then takes the bound port', async () => {
    const app = open(0);
    const unbound = await app.inject({
      method: 'GET',
      url: '/status',
      headers: host('127.0.0.1:0'),
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const bound = typeof address === 'object' && address !== null ? address.port : -1;
    const right = await app.inject({
      method: 'GET',
      url: '/status',
      headers: host(`127.0.0.1:${String(bound)}`),
    });
    const zero = await app.inject({ method: 'GET', url: '/status', headers: host('127.0.0.1:0') });

    expect(unbound.statusCode).toBe(421);
    expect(right.statusCode).toBe(200);
    expect(zero.statusCode).toBe(421);
  });

  it('origin guard: with the token, Origin http://127.0.0.1:port and http://localhost:port pass, port + 1, no port, null and https refuse 403, and every present Origin refuses while the port is unknown', async () => {
    const app = open();
    const call = async (origin: string): Promise<number> =>
      (
        await app.inject({
          method: 'POST',
          url: '/shutdown',
          headers: { ...host(`127.0.0.1:${String(PORT)}`), origin, 'x-apt-token': TOKEN },
        })
      ).statusCode;

    expect(await call(`http://127.0.0.1:${String(PORT)}`)).toBe(200);
    expect(await call(`http://localhost:${String(PORT)}`)).toBe(200);
    expect(await call(`http://127.0.0.1:${String(PORT + 1)}`)).toBe(403);
    expect(await call('http://127.0.0.1')).toBe(403);
    expect(await call('null')).toBe(403);
    expect(await call(`https://127.0.0.1:${String(PORT)}`)).toBe(403);

    expect(allowedOrigins(null)).toEqual([]);
    expect(allowedOrigins(0)).toEqual([]);
    expect(allowedOrigins(PORT)).toEqual([
      `http://127.0.0.1:${String(PORT)}`,
      `http://localhost:${String(PORT)}`,
    ]);
    // The guards alone, with a port not yet known: a present Origin is refused 403.
    const [, originGuard] = createGuards({ token: TOKEN, port: () => null, open: () => false });
    const sent: number[] = [];
    const reply = {
      code: (status: number) => {
        sent.push(status);
        return { send: () => reply };
      },
    };
    const request = { headers: { origin: 'http://127.0.0.1:0' } };
    // @ts-expect-error -- a two-field stand-in for the request and the reply the guard reads
    await originGuard?.(request, reply);
    expect(sent).toEqual([403]);
  });

  it('token guard: passes without a token only a method and route url the open predicate names, never a prefix', async () => {
    const app = createServer({
      port: PORT,
      token: TOKEN,
      logger: silentLogger(),
      open: (method, url) => method === 'GET' && (url === '/hub/' || url === '/hub/assets/a.js'),
    });
    opened.push(app);
    app.get('/hub/', () => ({ ok: true }));
    app.get('/hub/assets/a.js', () => ({ ok: true }));
    app.get('/hub/assets/a.js.map', () => ({ ok: true }));
    app.get('/hub/screens', () => ({ ok: true }));
    app.post('/hub/', () => ({ ok: true }));
    const status = async (method: 'GET' | 'POST', url: string): Promise<number> =>
      (await app.inject({ method, url, headers: host(`127.0.0.1:${String(PORT)}`) })).statusCode;

    expect(await status('GET', '/hub/')).toBe(200);
    expect(await status('GET', '/hub/assets/a.js')).toBe(200);
    expect(await status('GET', '/hub/assets/a.js.map')).toBe(401);
    expect(await status('GET', '/hub/screens')).toBe(401);
    expect(await status('POST', '/hub/')).toBe(401);
  });

  it('TS-MOD-24: a route that spreads GUARD_REPLIES before a 4xx range answers the guards with their bodies; without it the range fails them into a 500', async () => {
    const app = createServer({ port: PORT, token: TOKEN, logger: silentLogger() });
    opened.push(app);
    const range = z.strictObject({ error: z.strictObject({ code: z.int() }) });
    const ok = z.strictObject({});
    app.get(
      '/spread',
      { schema: { response: { ...GUARD_REPLIES, 200: ok, '4xx': range } } },
      () => ({}),
    );
    app.get('/range', { schema: { response: { 200: ok, '4xx': range } } }, () => ({}));
    const base = host(`127.0.0.1:${String(PORT)}`);
    const reply = async (url: string, headers: Readonly<Record<string, string>>) => {
      const res = await app.inject({ method: 'GET', url, headers });
      const body: unknown = res.json();
      return [res.statusCode, body] as const;
    };

    expect(await reply('/spread', base)).toEqual([401, UNAUTHORIZED]);
    expect(await reply('/spread', { ...base, origin: 'http://evil.example' })).toEqual([
      403,
      { ok: false, error: 'Origin not allowed' },
    ]);
    expect(await reply('/spread', host('example.com'))).toEqual([
      421,
      { ok: false, error: 'wrong Host header' },
    ]);
    expect((await reply('/range', base))[0]).toBe(500);
  });

  it('refuses a token that is not 64 lower-case hex at construction', () => {
    expect(() => createServer({ port: PORT, token: '', logger: silentLogger() })).toThrow(
      /64 lower-case hex/,
    );
  });
});
