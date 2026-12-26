// @layer module. S6 R11, AC9: main's /proxy/ sends trade2 to the daemon with the token and refuses every other host and a foreign page.
// S17 R24-R27, AC25: the EE2 price host's reads go to the daemon client (X73), no fetch ever names that host.
import { afterEach, describe, expect, it } from 'vitest';
import { clientOnFake } from '../../test/fake-daemon-client.ts';
import { startFakeDaemon, type FakeDaemon, type FakeRequest } from '../../test/fake-daemon.ts';
import { createDaemonClient } from './daemon-client/client.ts';
import type { EwDaemon, EwRequest } from './ew-routes.ts';
import { routeProxy, type ProxyAnswer } from './proxy-routes.ts';

const MAIN_PORT = 4000;
const OWN = `http://127.0.0.1:${String(MAIN_PORT)}`;
const SEARCH_URL = '/proxy/www.pathofexile.com/api/trade2/search/Forbidden%20Rites';
const SEARCH_BODY = '{"query":{"status":{"option":"securable"},"type":"Sapphire Ring"}}';
const SEARCH_ANSWER = '{"id":"abc","result":["r1"],"total":1}';
const PRICE_URL = '/proxy/api.exiledexchange2.dev/proxy/data/item-drop.json';
const SEARCH_ROUTE = 'POST /trade2/search/Forbidden%20Rites';
// The daemon's rate headers (GGG's, through the trade-proxy): EE2's limiter reads them from main's answer.
const RATE = {
  'x-rate-limit-policy': 'trade-search-request-limit',
  'x-rate-limit-rules': 'Account,Ip',
  'x-rate-limit-account': '3:5:60',
  'x-rate-limit-account-state': '1:5:0',
} as const;

type Ask = {
  readonly method: string;
  readonly url: string;
  readonly body?: string;
  readonly headers?: Record<string, string>;
};

const requestOf = (ask: Ask): EwRequest => ({
  url: ask.url,
  method: ask.method,
  headers: { host: `127.0.0.1:${String(MAIN_PORT)}`, ...ask.headers },
  socket: { localPort: MAIN_PORT },
  setEncoding: () => undefined,
  [Symbol.asyncIterator]: async function* chunks() {
    yield await Promise.resolve(ask.body ?? '');
  },
});

const textOf = (answer: ProxyAnswer): string =>
  typeof answer.body === 'string' ? answer.body : new TextDecoder().decode(answer.body);

type Rig = {
  readonly fake: FakeDaemon;
  readonly searches: FakeRequest[];
  readonly ask: (ask: Ask) => Promise<ProxyAnswer>;
  readonly close: () => Promise<void>;
};

const startRig = async (rigs: Rig[]): Promise<Rig> => {
  const searches: FakeRequest[] = [];
  const fake = await startFakeDaemon({
    [SEARCH_ROUTE]: (request) => {
      searches.push(request);
      return { status: 200, body: SEARCH_ANSWER, headers: { ...RATE, 'set-cookie': 'x=1' } };
    },
  });
  const { client, close } = clientOnFake(fake);
  const running: EwDaemon = { kind: 'running', client };
  const deps = {
    daemon: async () => Promise.resolve(running),
  };
  const rig: Rig = {
    fake,
    searches,
    ask: async (ask) => routeProxy(ask.url, requestOf(ask), deps),
    close,
  };
  rigs.push(rig);
  return rig;
};

const urlOf = (input: string | URL | Request): string =>
  input instanceof Request ? input.url : input.toString();

type Seen = { readonly url: string; readonly init: RequestInit | undefined };

const fakeFetch =
  (seen: Seen[], answer: () => Response): typeof globalThis.fetch =>
  async (input, init) => {
    seen.push({ url: urlOf(input), init });
    return Promise.resolve(answer());
  };

describe('proxy routes', () => {
  const rigs: Rig[] = [];
  afterEach(async () => {
    await Promise.all(rigs.splice(0).map(async (rig) => rig.close()));
  });

  it('trade2 search reaches the fake daemon with body and token, api.exiledexchange2.dev item-drop.json answers [] in main, poe.ninja and evil.example answer 403 and a foreign page origin 403', async () => {
    const rig = await startRig(rigs);
    const search = await rig.ask({
      method: 'POST',
      url: SEARCH_URL,
      body: SEARCH_BODY,
      headers: { 'content-type': 'application/json', origin: OWN },
    });
    expect([search.status, textOf(search)]).toEqual([200, SEARCH_ANSWER]);
    // The rate headers pass to the renderer, every other daemon header stays behind.
    expect(search.headers).toEqual({ 'content-type': 'application/json', ...RATE });
    expect(rig.searches.map((s) => [s.method, s.path, s.body, s.headers['x-apt-token']])).toEqual([
      ['POST', '/trade2/search/Forbidden%20Rites', SEARCH_BODY, rig.fake.token],
    ]);

    const drop = await rig.ask({ method: 'GET', url: PRICE_URL });
    expect([drop.status, textOf(drop)]).toEqual([200, '[]']);

    const ninja = await rig.ask({ method: 'GET', url: '/proxy/poe.ninja/x' });
    const evil = await rig.ask({ method: 'GET', url: '/proxy/evil.example/x' });
    const foreign = await rig.ask({
      method: 'POST',
      url: SEARCH_URL,
      body: SEARCH_BODY,
      headers: { origin: 'http://evil.example' },
    });
    const foreignPrice = await rig.ask({
      method: 'GET',
      url: PRICE_URL,
      headers: { origin: 'http://evil.example' },
    });
    expect([ninja, evil, foreign, foreignPrice].map((a) => a.status)).toEqual([403, 403, 403, 403]);
    expect(textOf(ninja)).toContain('host not allowed');
    // Nothing refused reached the daemon.
    expect(rig.searches).toHaveLength(1);
  });

  it('a cross-site or same-site request with no origin answers 403 on trade2 fetch and the price host, never reaching the daemon', async () => {
    const rig = await startRig(rigs);
    const urls = ['/proxy/www.pathofexile.com/api/trade2/fetch/r1?query=abc', PRICE_URL];
    const refused = [];
    for (const site of ['cross-site', 'same-site']) {
      for (const url of urls) {
        refused.push(await rig.ask({ method: 'GET', url, headers: { 'sec-fetch-site': site } }));
      }
    }
    expect(refused.map((a) => [a.status, textOf(a)])).toEqual(
      Array.from({ length: 4 }, () => [403, '{"error":{"code":2,"message":"origin not allowed"}}']),
    );
    const own = await rig.ask({
      method: 'GET',
      url: PRICE_URL,
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    const direct = await rig.ask({
      method: 'GET',
      url: PRICE_URL,
      headers: { 'sec-fetch-site': 'none' },
    });
    expect([own.status, direct.status]).toEqual([200, 200]);
    expect(rig.searches).toEqual([]);
  });

  it('answers 502 daemon unavailable in GGG shape with the launcher reason when the daemon could not start', async () => {
    const failed: EwDaemon = { kind: 'failed', reason: 'daemon.port-in-use: 127.0.0.1:17860' };
    const answer = await routeProxy(
      SEARCH_URL,
      requestOf({ method: 'POST', url: SEARCH_URL, body: SEARCH_BODY }),
      {
        daemon: async () => Promise.resolve(failed),
      },
    );
    expect([answer.status, textOf(answer)]).toEqual([
      502,
      '{"error":{"code":1,"message":"daemon unavailable: daemon.port-in-use: 127.0.0.1:17860"}}',
    ]);
  });

  it('refuses a trade2 path that would leave /trade2/ once normalised', async () => {
    const rig = await startRig(rigs);
    const escapes = await Promise.all(
      ['../../shutdown', '%2e%2e/%2E%2E/shutdown', 'search\\..\\..\\shutdown'].map(async (rest) =>
        rig.ask({
          method: 'POST',
          url: `/proxy/www.pathofexile.com/api/trade2/${rest}`,
          body: '{}',
        }),
      ),
    );
    expect(escapes.map((a) => a.status)).toEqual([403, 403, 403]);
    expect(rig.searches).toEqual([]);
  });
});

describe('routeProxy', () => {
  it('every price path reaches the daemon client and no injected fetch sees an api.exiledexchange2.dev URL, and ninjaEe2 sends GET /ninja/ee2/<path> with x-apt-token and the hop deadline', async () => {
    const token = 'c'.repeat(64);
    const seen: Seen[] = [];
    const deadlines: number[] = [];
    const client = createDaemonClient(
      {
        dataDir: 'C:\\ew-data',
        port: 17860,
        log: () => undefined,
        readText: () => ({ ok: true, value: token }),
      },
      {
        fetch: fakeFetch(
          seen,
          () =>
            new Response('{"schemaVersion":1}', {
              status: 200,
              headers: { 'content-type': 'application/json; charset=utf-8' },
            }),
        ),
        timeout: (ms) => {
          deadlines.push(ms);
          return new AbortController().signal;
        },
      },
    );
    const running: EwDaemon = { kind: 'running', client };
    const deps = { daemon: async () => Promise.resolve(running) };
    const ask = async (url: string): Promise<ProxyAnswer> =>
      routeProxy(url, requestOf({ method: 'GET', url }), deps);
    const host = '/proxy/api.exiledexchange2.dev/proxy';

    const answers = [
      await ask(`${host}/data/item-drop.json?v=3`),
      await ask(`${host}/data/namespaceMap.json`),
      await ask(`${host}/Forbidden%20Rites/overviewData.json`),
      await ask(`${host}/standard/overviewData.json`),
    ];

    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);
    expect(seen.map((s) => [s.init?.method, s.url])).toEqual([
      ['GET', 'http://127.0.0.1:17860/ninja/ee2/namespace-map'],
      ['GET', 'http://127.0.0.1:17860/ninja/ee2/overview?league=Forbidden%20Rites'],
      ['GET', 'http://127.0.0.1:17860/ninja/ee2/overview?league=Standard'],
    ]);
    expect(seen.some((s) => s.url.includes('exiledexchange2'))).toBe(false);
    expect(seen.map((s) => new Headers(s.init?.headers).get('x-apt-token'))).toEqual([
      token,
      token,
      token,
    ]);
    expect(deadlines).toEqual([10_000, 10_000, 10_000]);
  });
});
