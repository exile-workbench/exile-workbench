// @layer module. S34 R2, R3 (AC2, AC3): every agent route sits behind the root's guards, which answer before any body
// is read; the scope's parser and error handler answer R3's texts and stay inside the scope.
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { AGENT_ROUTES, HOST, TOKEN, serveAgent } from './agent.testing.ts';

const UNAUTHORIZED = { ok: false, error: 'missing or wrong X-APT-Token' } as const;
const TWO_MB = 'x'.repeat(2 * 1024 * 1024);

/** The agent scope, and the urls whose body was about to be read. */
const spiedAgent = async () => {
  const parsed: string[] = [];
  const served = await serveAgent({
    before: (app) => {
      // Root-level: runs after the guards for every route, in the agent scope too, once a body is about to be read.
      app.addHook('preParsing', async (request, _reply, payload) => {
        parsed.push(request.url);
        return payload;
      });
    },
  });
  return { served, parsed };
};

describe('agent guards', () => {
  it('every route of S34 and S35 with no token, a wrong token and a 2 MB body answers 401 with the exact body and a body spy sees nothing', async () => {
    const { served, parsed } = await spiedAgent();
    const tokens: readonly (Readonly<Record<string, string>> | null)[] = [
      null,
      { 'x-apt-token': 'b'.repeat(64) },
      { 'x-apt-token': '' },
    ];
    for (const route of AGENT_ROUTES) {
      for (const token of tokens) {
        const answer = await served.app.inject({
          method: route.method,
          // The token in the query string is no token: only the header counts.
          url: `${route.url}?x-apt-token=${TOKEN}&token=${TOKEN}`,
          headers: { host: HOST, 'content-type': 'application/json', ...token },
          payload: TWO_MB,
        });
        expect([route.url, answer.statusCode, answer.json()]).toEqual([
          route.url,
          401,
          UNAUTHORIZED,
        ]);
      }
    }
    expect(parsed).toEqual([]);
    await served.app.close();
  });

  it('with the token, a web Origin answers 403 and a foreign Host 421 before the body is read, the loopback names pass', async () => {
    const { served, parsed } = await spiedAgent();
    const origin = await served.call({
      method: 'POST',
      url: '/v1/agent/trade/search',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      payload: TWO_MB,
    });
    const host = await served.call({
      method: 'POST',
      url: '/v1/agent/trade/search',
      headers: { host: 'evil.example:17861', 'content-type': 'application/json' },
      payload: TWO_MB,
    });
    expect([origin.statusCode, origin.json()]).toEqual([
      403,
      { ok: false, error: 'Origin not allowed' },
    ]);
    expect([host.statusCode, host.json()]).toEqual([
      421,
      { ok: false, error: 'wrong Host header' },
    ]);
    expect(parsed).toEqual([]);
    const localhost = await served.call({
      method: 'GET',
      url: '/v1/agent/rates',
      headers: { host: 'LOCALHOST:17861' },
    });
    expect(localhost.statusCode).toBe(503);
    await served.app.close();
  });

  it('an unknown /v1 url answers the door 404 with the token and 401 without, never the ApiError shape', async () => {
    const served = await serveAgent();
    const known = await served.call({ method: 'GET', url: '/v1/agent/nothing' });
    const bare = await served.app.inject({
      method: 'GET',
      url: '/v1/agent/nothing',
      headers: { host: HOST },
    });
    expect([known.statusCode, known.json()]).toEqual([
      404,
      { ok: false, error: 'no such agent route' },
    ]);
    expect([bare.statusCode, bare.json()]).toEqual([401, UNAUTHORIZED]);
    await served.app.close();
  });

  it('a handler that throws answers 500 in the door shape with no message, stack or path of the error', async () => {
    // No status module in this run: /v1/status's builder throws `no status module`.
    const served = await serveAgent({ without: ['status'] });
    const answer = await served.call({ method: 'GET', url: '/v1/status' });
    expect([answer.statusCode, answer.json()]).toEqual([
      500,
      { ok: false, error: 'internal error' },
    ]);
    expect(answer.body).not.toMatch(/status module|at |\\|\//);
    await served.app.close();
  });
});

describe('agent body errors', () => {
  it("invalid JSON, text/plain and a body past the cap answer R3's 400 texts, never payload_too_large or an ApiError body", async () => {
    const served = await serveAgent();
    const post = async (url: string, type: string, payload: string) => {
      const answer = await served.call({
        method: 'POST',
        url,
        headers: { 'content-type': type },
        payload,
      });
      const body: unknown = answer.json();
      return [answer.statusCode, body] as const;
    };
    const prefix = 'bad agent search: ';
    expect(await post('/v1/agent/trade/search', 'application/json', '{not json')).toEqual([
      400,
      { ok: false, error: `${prefix}the body must be a JSON object` },
    ]);
    expect(await post('/v1/agent/trade/search', 'text/plain', '{"query":{}}')).toEqual([
      400,
      { ok: false, error: `${prefix}the body must be a JSON object` },
    ]);
    expect(await post('/v1/agent/trade/search', 'application/json', '[1]')).toEqual([
      400,
      { ok: false, error: `${prefix}the body must be a JSON object` },
    ]);
    expect(await post('/v1/agent/trade/search', 'application/json', 'x'.repeat(65_537))).toEqual([
      400,
      { ok: false, error: 'request body larger than 65536 bytes' },
    ]);
    expect(await post('/v1/agent/price/item', 'application/json', 'x'.repeat(1_048_577))).toEqual([
      400,
      { ok: false, error: 'request body larger than 1048576 bytes' },
    ]);
    expect(await post('/v1/agent/ninja/prices', 'application/json', '{"league":"x"}')).toEqual([
      400,
      { ok: false, error: 'bad agent ninja prices: unknown field "league"' },
    ]);
    const twice = await served.call({
      method: 'GET',
      url: '/v1/agent/characters?game=poe2&game=poe1',
    });
    expect([twice.statusCode, twice.json()]).toEqual([
      400,
      { ok: false, error: 'bad agent character: query member "game" is given twice' },
    ]);
    await served.app.close();
  });

  it("the scope's parser and error handler stay inside it: a root route still parses JSON to an object and answers its 413 as an ApiError", async () => {
    const served = await serveAgent({
      before: (app) => {
        app.withTypeProvider<ZodTypeProvider>().post(
          '/probe',
          {
            bodyLimit: 64,
            schema: {
              body: z.strictObject({ a: z.int() }),
              response: { 200: z.strictObject({ kind: z.string() }) },
            },
          },
          (request) => ({ kind: typeof request.body }),
        );
      },
    });
    const parsed = await served.call({
      method: 'POST',
      url: '/probe',
      headers: { 'content-type': 'application/json' },
      payload: '{"a":1}',
    });
    const large = await served.call({
      method: 'POST',
      url: '/probe',
      headers: { 'content-type': 'application/json' },
      payload: `{"a":${'1'.repeat(100)}}`,
    });
    expect([parsed.statusCode, parsed.json()]).toEqual([200, { kind: 'object' }]);
    expect(large.statusCode).toBe(413);
    expect(large.json()).toMatchObject({ code: 'payload_too_large' });
    await served.app.close();
  });
});

describe('agent route schemas', () => {
  it('the every-route-has-schema harness lists each agent route with its body and every response status', async () => {
    const seen: { method: string; url: string; body: boolean; response: string[] }[] = [];
    const served = await serveAgent({
      before: (app) => {
        app.addHook('onRoute', (route) => {
          const schema = route.schema ?? {};
          const methods = Array.isArray(route.method) ? route.method : [route.method];
          for (const method of methods) {
            seen.push({
              method,
              url: route.url,
              body: schema.body !== undefined,
              response: Object.keys(schema.response ?? {}),
            });
          }
        });
      },
    });
    const agent = seen.filter((route) => route.url.startsWith('/v1/'));
    const names = agent.map((route) => `${route.method} ${route.url}`);
    expect(names).toHaveLength(AGENT_ROUTES.length);
    expect(names).toEqual(
      expect.arrayContaining(AGENT_ROUTES.map((route) => `${route.method} ${route.url}`)),
    );
    for (const route of agent) {
      expect([route.url, route.body]).toEqual([route.url, route.method === 'POST']);
      expect(route.response).toEqual(expect.arrayContaining(['200', '500']));
      if (route.url !== '/v1/status') {
        expect([route.url, route.response]).toEqual([
          route.url,
          // 401 and 421 are the guards' replies, declared on every route by the server (TS-MOD-24).
          ['200', '400', '401', '403', '404', '421', '429', '500', '502', '503'],
        ]);
      }
    }
    await served.app.close();
  });
});
