// @layer module. S14 AC3-AC7, AC9, R3-R7: the Hub's documents and assets over the real server and guards: the token only in a top-level document load, exact asset routes, the exact open set, no CORS header.
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../../http/server.ts';
import { PLACEHOLDER, type HubBuild } from '../../start/hub-build.ts';
import { openPaths, registerDocuments } from './documents.ts';

const PORT = 17870;
const CANARY = '5ca1ab1e'.repeat(8);
const HOST = { host: `127.0.0.1:${String(PORT)}` } as const;
const TOP = { ...HOST, 'sec-fetch-site': 'none', 'sec-fetch-dest': 'document' } as const;
const HEX64 = /[0-9a-f]{64}/u;

const goodBuild = (): HubBuild => ({
  documents: new Map([
    ['/hub/', { head: '<html><head>', tail: '<title>Hub</title></head></html>' }],
    ['/hub/launcher.html', { head: '<html><head>', tail: '</head></html>' }],
  ]),
  assets: new Map([
    [
      '/hub/assets/a.js',
      { bytes: Buffer.from('console.log(1)'), type: 'text/javascript; charset=utf-8' },
    ],
    ['/hub/assets/b.css', { bytes: Buffer.from('body{}'), type: 'text/css; charset=utf-8' }],
  ]),
});

const R3 = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
} as const;

// Values a test made, handed back once to the afterEach that disposes of them.
const createHeld = <T>(): { readonly add: (item: T) => void; readonly take: () => T[] } => {
  const items: T[] = [];
  return {
    add: (item) => {
      items.push(item);
    },
    take: () => items.splice(0),
  };
};
const opened = createHeld<FastifyInstance>();
afterEach(async () => {
  await Promise.all(opened.take().map(async (app) => app.close()));
});

// The real server and guards with the Hub's routes, its log captured line by line.
const serve = async (build: HubBuild | null): Promise<{ app: FastifyInstance; log: string[] }> => {
  const log: string[] = [];
  const logger = pino(
    { level: 'trace' },
    {
      write: (line: string) => {
        log.push(line);
      },
    },
  );
  const open = openPaths(build);
  const app = createServer({
    port: PORT,
    token: CANARY,
    logger,
    open: (method, url) => method === 'GET' && url !== undefined && open.has(url),
  });
  registerDocuments(app, { build, token: CANARY });
  app.get('/hub/screens', () => ({ ok: true, screens: [] }));
  app.get('/status', () => ({ ok: true }));
  app.get('/hub/data/x/y', () => ({ ok: true }));
  opened.add(app);
  await app.ready();
  return { app, log };
};

const count = (text: string, part: string): number => text.split(part).length - 1;

describe('hub documents', () => {
  it('a top-level GET /hub/ with no token answers 200 with the token in the meta once and every R3 header, and GET /hub answers 308 to /hub/', async () => {
    const { app } = await serve(goodBuild());
    const page = await app.inject({ method: 'GET', url: '/hub/', headers: TOP });
    expect(page.statusCode).toBe(200);
    expect(count(page.body, `<meta name="ew-token" content="${CANARY}">`)).toBe(1);
    expect(page.body).not.toContain(PLACEHOLDER);
    for (const [name, value] of Object.entries(R3)) {
      expect(page.headers[name]).toBe(value);
    }
    const launcher = await app.inject({ method: 'GET', url: '/hub/launcher.html', headers: HOST });
    expect(launcher.statusCode).toBe(200);

    const bare = await app.inject({ method: 'GET', url: '/hub', headers: HOST });
    expect(bare.statusCode).toBe(308);
    expect(bare.headers.location).toBe('/hub/');
  });

  it('GET / leads a browser to /hub/, and any other caller is answered as at an unknown path', async () => {
    const { app } = await serve(goodBuild());
    const accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
    const page = await app.inject({ method: 'GET', url: '/', headers: { ...TOP, accept } });
    expect([page.statusCode, page.headers.location]).toEqual([302, '/hub/']);

    const callers = [
      { ...HOST, accept: 'application/json' },
      { ...HOST, 'x-apt-token': CANARY },
      { ...HOST, accept, host: 'evil.example' },
    ];
    const answers = async (url: string) =>
      Promise.all(
        callers.map(async (headers) => {
          const answer = await app.inject({ method: 'GET', url, headers });
          return [answer.statusCode, answer.json<unknown>()];
        }),
      );
    const unknown = await answers('/no-such-path');
    expect(unknown.map(([status]) => status)).toEqual([401, 404, 421]);
    expect(await answers('/')).toEqual(unknown);
  });
});

describe('hub documents attack', () => {
  it('cross-site, same-site, iframe, script, empty and a foreign Origin answer 403, a foreign Host 421, and no body holds 64 hex', async () => {
    const { app } = await serve(goodBuild());
    const cases = [
      { ...HOST, 'sec-fetch-site': 'cross-site' },
      { ...HOST, 'sec-fetch-site': 'same-site' },
      { ...HOST, 'sec-fetch-dest': 'iframe' },
      { ...HOST, 'sec-fetch-dest': 'script' },
      { ...HOST, 'sec-fetch-dest': 'empty' },
      { ...TOP, origin: 'http://evil.example' },
    ];
    for (const headers of cases) {
      const res = await app.inject({ method: 'GET', url: '/hub/', headers });
      expect(res.statusCode).toBe(403);
      expect(res.body).not.toMatch(HEX64);
    }
    const host = await app.inject({
      method: 'GET',
      url: '/hub/',
      headers: { ...TOP, host: `evil.example:${String(PORT)}` },
    });
    expect(host.statusCode).toBe(421);
    expect(host.body).not.toMatch(HEX64);
  });

  it('a canary token appears only in 200 document bodies, never in the captured log, assets, 401, 403, 404 or 421 bodies', async () => {
    const { app, log } = await serve(goodBuild());
    const calls = [
      { url: '/hub/', headers: TOP },
      { url: '/hub/launcher.html', headers: TOP },
      { url: '/hub/', headers: { ...HOST, 'sec-fetch-dest': 'iframe' } },
      { url: '/hub/', headers: { ...TOP, host: 'evil.example' } },
      { url: '/hub/assets/a.js', headers: HOST },
      { url: '/hub/assets/b.css', headers: HOST },
      { url: '/hub/screens', headers: HOST },
      { url: '/hub/screens', headers: { ...HOST, 'x-apt-token': CANARY } },
      { url: '/status', headers: HOST },
      { url: '/nowhere', headers: { ...HOST, 'x-apt-token': CANARY } },
    ];
    const statuses = new Set<number>();
    for (const call of calls) {
      const res = await app.inject({ method: 'GET', ...call });
      statuses.add(res.statusCode);
      const isDocument =
        res.statusCode === 200 && res.headers['content-type'] === R3['content-type'];
      expect(count(res.body, CANARY)).toBe(isDocument ? 1 : 0);
    }
    expect([...statuses].sort((a, b) => a - b)).toEqual([200, 401, 403, 404, 421]);
    expect(log.length).toBeGreaterThan(0);
    expect(log.filter((line) => line.includes(CANARY))).toEqual([]);
  });
});

describe('hub assets', () => {
  it('a listed asset answers its type, the immutable cache and nosniff, and dot-dot, encoded dot-dot, case variants and .map never answer 200 or a document', async () => {
    const { app } = await serve(goodBuild());
    const asset = await app.inject({ method: 'GET', url: '/hub/assets/a.js', headers: HOST });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(asset.headers['x-content-type-options']).toBe('nosniff');
    expect(asset.body).toBe('console.log(1)');

    for (const url of [
      '/hub/assets/../index.html',
      '/hub/assets/%2e%2e/index.html',
      '/hub/assets/A.JS',
      '/hub/assets/a.js.map',
      '/hub/assets/..%2fa.js',
    ]) {
      const res = await app.inject({ method: 'GET', url, headers: TOP });
      expect(res.statusCode).not.toBe(200);
      expect(res.body).not.toContain('<html>');
      expect(res.body).not.toContain(CANARY);
    }
  });
});

describe('hub open set', () => {
  it('with no token /hub/screens, /hub/data/x/y, an unlisted asset, POST /hub/ and /bus/x answer 401', async () => {
    const { app } = await serve(goodBuild());
    for (const [method, url] of [
      ['GET', '/hub/screens'],
      ['GET', '/hub/data/x/y'],
      ['GET', '/hub/assets/unknown.js'],
      ['POST', '/hub/'],
      ['GET', '/bus/x'],
    ] as const) {
      const res = await app.inject({ method, url, headers: HOST });
      expect(res.statusCode).toBe(401);
    }
    const unbuilt = await serve(null);
    const missing = await unbuilt.app.inject({ method: 'GET', url: '/hub/', headers: TOP });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ code: 'not_found', message: 'the Hub is not built' });
  });

  it('no answer carries an access-control header and OPTIONS with a foreign Origin answers 403', async () => {
    const { app } = await serve(goodBuild());
    const answers = await Promise.all([
      app.inject({ method: 'GET', url: '/hub/', headers: TOP }),
      app.inject({ method: 'GET', url: '/hub/assets/a.js', headers: HOST }),
      app.inject({ method: 'GET', url: '/hub/screens', headers: HOST }),
      app.inject({
        method: 'GET',
        url: '/hub/',
        headers: { ...TOP, origin: 'http://evil.example' },
      }),
      app.inject({
        method: 'OPTIONS',
        url: '/hub/screens',
        headers: { ...HOST, origin: 'http://evil.example' },
      }),
    ]);
    expect(answers.at(-1)?.statusCode).toBe(403);
    for (const answer of answers) {
      expect(
        Object.keys(answer.headers).filter((name) => name.startsWith('access-control-')),
      ).toEqual([]);
    }
  });
});
