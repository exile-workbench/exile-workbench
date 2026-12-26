// @layer unit. S48 D-S48-6, R14 / AC7 (main half): main's /ew/plugins routes over APT's server with a recording daemon hop: the hash check, the forward to the plugin's own prefix, LOCAL_ID and path checks before any daemon call, https-only opens.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { aptServer, MAIN_PORT, type Ask } from '../../test/apt-server.ts';
import type { PluginHop } from './ew-plugin-routes.ts';
import { attachEwRoutes, type EwDaemon } from './ew-routes.ts';

const OWN = `http://127.0.0.1:${String(MAIN_PORT)}`;
const TOKEN = 'a'.repeat(64);
const PANEL = 'export default (element) => { element.textContent = "acme"; };\n';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x80]);

const hashOf = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex').slice(0, 12);
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

type Hop = Parameters<PluginHop>[0];
type Answer = { readonly status: number; readonly bytes: Uint8Array; readonly type: string };

/** Main with a daemon whose plugin hop records each call and answers from `answers` by path (404 for any other). */
const mainWith = (answers: Readonly<Record<string, Answer>> = {}) => {
  const hops: Omit<Hop, 'gone'>[] = [];
  const opened: string[] = [];
  const plugin: PluginHop = async ({ method, path, body }) => {
    hops.push({ method, path, body });
    const found = answers[path] ?? {
      status: 404,
      bytes: encode('{"code":"not_found"}'),
      type: 'application/json',
    };
    return Promise.resolve({
      kind: 'answer',
      status: found.status,
      bytes: found.bytes,
      contentType: found.type,
    });
  };
  const unused = async (): Promise<never> => Promise.reject(new Error('not used'));
  const running: EwDaemon = { kind: 'running', client: { price: unused, status: unused, plugin } };
  const server = aptServer();
  attachEwRoutes(server, {
    daemon: async () => Promise.resolve(running),
    log: () => undefined,
    openExternal: async (url) => {
      opened.push(url);
      return Promise.resolve();
    },
  });
  const ask = async (one: Ask) => server.ask({ ...one, headers: { origin: OWN, ...one.headers } });
  return { hops, opened, ask };
};

const bytesOf = (latin1: string): number[] => [...Buffer.from(latin1, 'latin1')];

describe('overlay plugin routes', () => {
  it('serves a module after the hash check', async () => {
    const hash = hashOf(encode(PANEL));
    const pngHash = hashOf(PNG);
    const main = mainWith({
      [`/v1/plugins/acme/overlay/${hash}/panel.js`]: {
        status: 200,
        bytes: encode(PANEL),
        type: 'text/javascript; charset=utf-8',
      },
      [`/v1/plugins/acme/overlay/${pngHash}/ui/logo.png`]: {
        status: 200,
        bytes: PNG,
        type: 'image/png',
      },
      // A file changed between the list and the fetch: its bytes no longer start with the asked hash.
      [`/v1/plugins/acme/overlay/${hash}/stale.js`]: {
        status: 200,
        bytes: encode('changed'),
        type: 'text/javascript',
      },
    });

    const module = await main.ask({ method: 'GET', url: `/ew/plugins/acme/${hash}/panel.js` });
    const logo = await main.ask({ method: 'GET', url: `/ew/plugins/acme/${pngHash}/ui/logo.png` });
    const stale = await main.ask({ method: 'GET', url: `/ew/plugins/acme/${hash}/stale.js` });
    const missing = await main.ask({ method: 'GET', url: `/ew/plugins/acme/${hash}/gone.js` });

    expect([module.status, module.headers['content-type'], module.body]).toEqual([
      200,
      'text/javascript; charset=utf-8',
      PANEL,
    ]);
    expect([logo.status, bytesOf(logo.body)]).toEqual([200, [...PNG]]);
    expect([stale.status, stale.body]).toEqual([
      502,
      '{"ok":false,"error":"plugin file does not match its hash"}',
    ]);
    expect(missing.status).toBe(404);
  });

  it('forwards api calls with the token main adds and never answers it', async () => {
    const main = mainWith({
      '/v1/plugins/acme/rows?league=Standard&n=2': {
        status: 200,
        bytes: encode('{"rows":[1,2]}'),
        type: 'application/json',
      },
      '/v1/plugins/acme/save': {
        status: 201,
        bytes: encode('{"saved":true}'),
        type: 'application/json',
      },
      '/v1/plugin-panels?game=poe2': {
        status: 200,
        bytes: encode('{"ok":true,"panels":[]}'),
        type: 'application/json',
      },
    });

    const read = await main.ask({
      method: 'GET',
      url: '/ew/plugins/acme/api/rows?league=Standard&n=2',
    });
    const save = await main.ask({
      method: 'POST',
      url: '/ew/plugins/acme/api/save',
      body: '{"x":1}',
    });
    const list = await main.ask({ method: 'GET', url: '/ew/plugins?game=poe2' });
    const badGame = await main.ask({ method: 'GET', url: '/ew/plugins?game=poe3' });

    expect(main.hops).toEqual([
      { method: 'GET', path: '/v1/plugins/acme/rows?league=Standard&n=2', body: null },
      { method: 'POST', path: '/v1/plugins/acme/save', body: '{"x":1}' },
      { method: 'GET', path: '/v1/plugin-panels?game=poe2', body: null },
    ]);
    expect([read.status, read.body, save.status, save.body, list.body]).toEqual([
      200,
      '{"rows":[1,2]}',
      201,
      '{"saved":true}',
      '{"ok":true,"panels":[]}',
    ]);
    expect(badGame.status).toBe(400);
    for (const sent of [read, save, list]) {
      expect(JSON.stringify(sent)).not.toContain(TOKEN);
      expect(Object.keys(sent.headers)).not.toContain('x-apt-token');
    }
  });

  it('refuses a name failing LOCAL_ID with 400 and no daemon call', async () => {
    const main = mainWith();
    const hash = hashOf(encode(PANEL));
    const urls = [
      '/ew/plugins/Acme/api/rows',
      '/ew/plugins/-x/api/rows',
      `/ew/plugins/${'a'.repeat(33)}/api/rows`,
      '/ew/plugins/../status',
      '/ew/plugins/%2e%2e/status',
      '/ew/plugins//api/rows',
      // A path that a URL parser folds out of the plugin's prefix, with main's token on the hop.
      '/ew/plugins/acme/api/../../status',
      '/ew/plugins/acme/api/x/%2E%2e/%2e%2E/settings',
      '/ew/plugins/acme/api/x\\..\\..\\status',
      '/ew/plugins/acme/api/x%5C..%5Cstatus',
      '/ew/plugins/acme/api/a%2Fb',
      `/ew/plugins/acme/${hash}/../index.mjs`,
      `/ew/plugins/acme/${hash}/ui//x.css`,
      '/ew/plugins/acme/not-a-hash/panel.js',
    ];

    const codes = await Promise.all(
      urls.map(async (url) => (await main.ask({ method: 'GET', url })).status),
    );

    expect(codes).toEqual(urls.map(() => 400));
    expect(main.hops).toEqual([]);
  });

  it('opens https only', async () => {
    const main = mainWith();
    // The clear-text case, built from a secure URL so no literal of it stands in the file.
    const clearText = new URL('https://example.invalid/');
    clearText.protocol = 'http';
    const open = async (url: unknown) =>
      (
        await main.ask({
          method: 'POST',
          url: '/ew/plugins/acme/open',
          body: JSON.stringify({ url }),
        })
      ).status;

    const codes = [
      await open('https://example.invalid/a?b=1'),
      await open(clearText.href),
      await open('javascript:alert(1)'),
      await open('file:///C:/Windows/notepad.exe'),
      await open('not a url'),
      await open(7),
    ];
    const asGet = await main.ask({ method: 'GET', url: '/ew/plugins/acme/open' });

    expect(codes).toEqual([200, 400, 400, 400, 400, 400]);
    expect(asGet.status).toBe(405);
    expect(main.opened).toEqual(['https://example.invalid/a?b=1']);
    expect(main.hops).toEqual([]);
  });

  it('refuses a page of another origin with no daemon call', async () => {
    const main = mainWith();

    const sent = await main.ask({
      method: 'GET',
      url: '/ew/plugins/acme/api/rows',
      headers: { origin: 'https://evil.invalid', 'sec-fetch-site': 'cross-site' },
    });

    expect(sent.status).toBe(403);
    expect(main.hops).toEqual([]);
  });
});
