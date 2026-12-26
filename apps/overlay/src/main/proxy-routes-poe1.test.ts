// @layer module. S24 R16, AC10, AC24: under poe1 main's /proxy/ sends APT's four trade routes (an allow-list), its league
// list and poe.ninja's dense overviews to a loopback fake daemon and refuses everything else with nothing sent; under poe2
// the same requests answer as today's map.
import { afterEach, describe, expect, it } from 'vitest';
import { clientOnFake } from '../../test/fake-daemon-client.ts';
import {
  startFakeDaemon,
  type FakeDaemon,
  type FakeHandler,
  type FakeRequest,
} from '../../test/fake-daemon.ts';
import type { EwDaemon, EwRequest } from './ew-routes.ts';
import { fixProfile } from './host-config.ts';
import { routeProxy, type ProxyAnswer } from './proxy-routes.ts';

const MAIN_PORT = 4000;
const OWN = `http://127.0.0.1:${String(MAIN_PORT)}`;
const GGG = '/proxy/www.pathofexile.com';
const IDS = Array.from({ length: 10 }, (_, i) => `id${String(i)}`).join(',');
const SEARCH_BODY = '{"query":{"status":{"option":"securable"},"type":"Sapphire Ring"}}';

type Ask = { readonly method: string; readonly url: string; readonly body?: string };

const requestOf = (ask: Ask): EwRequest => ({
  url: ask.url,
  method: ask.method,
  headers: { host: `127.0.0.1:${String(MAIN_PORT)}`, origin: OWN },
  socket: { localPort: MAIN_PORT },
  setEncoding: () => undefined,
  [Symbol.asyncIterator]: async function* chunks() {
    yield await Promise.resolve(ask.body ?? '');
  },
});

type Rig = {
  readonly fake: FakeDaemon;
  readonly seen: FakeRequest[];
  readonly ask: (ask: Ask) => Promise<ProxyAnswer>;
  readonly close: () => Promise<void>;
};

// Every route the fake knows answers 200 and is recorded, so a refused request is one the fake never saw; `answers`
// replaces a route's answer.
const startRig = async (answers: Readonly<Record<string, FakeHandler>> = {}): Promise<Rig> => {
  const seen: FakeRequest[] = [];
  const record = (request: FakeRequest) => {
    seen.push(request);
    return { status: 200, body: '{"ok":true}' };
  };
  const fake = await startFakeDaemon({ 'GET /*': record, 'POST /*': record, ...answers });
  const { client, close } = clientOnFake(fake);
  const running: EwDaemon = { kind: 'running', client };
  const deps = { daemon: async () => Promise.resolve(running) };
  return {
    fake,
    seen,
    ask: async (ask) => routeProxy(ask.url, requestOf(ask), deps),
    close,
  };
};

/** AC10's seven requests, in its order. */
const SEVEN = [
  { method: 'POST', url: `${GGG}/api/trade/search/Mercenaries`, body: SEARCH_BODY },
  { method: 'GET', url: `${GGG}/api/trade/fetch/${IDS}?query=q` },
  { method: 'GET', url: `${GGG}/api/leagues?type=main&realm=pc` },
  {
    method: 'GET',
    url: '/proxy/poe.ninja/poe1/api/economy/current/dense/overviews?league=Mercenaries&language=en',
  },
  { method: 'GET', url: '/proxy/www.poeprices.info/api?x' },
  { method: 'GET', url: `${GGG}/api/trade/../../status` },
  { method: 'POST', url: `${GGG}/api/trade2/search/poe2/X`, body: SEARCH_BODY },
] as const satisfies readonly Ask[];

describe('PoE1 proxy map', () => {
  const rigs: Rig[] = [];
  const rig = async (answers?: Readonly<Record<string, FakeHandler>>): Promise<Rig> => {
    const started = await startRig(answers);
    rigs.push(started);
    return started;
  };
  afterEach(async () => {
    fixProfile('poe2');
    await Promise.all(rigs.splice(0).map(async (r) => r.close()));
  });

  it("under poe1 the search, the fetch, the leagues read and the dense overview reach the daemon's trade, leagues and ninja poe1 routes, poeprices, a path leaving its prefix and a trade2 path answer 403 with nothing sent, and under poe2 the seven answer as today's map", async () => {
    fixProfile('poe1');
    const poe1 = await rig();
    const answers: ProxyAnswer[] = [];
    for (const ask of SEVEN) {
      answers.push(await poe1.ask(ask));
    }

    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200, 403, 403, 403]);
    expect(poe1.seen.map((s) => [s.method, s.path, s.headers['x-apt-token']])).toEqual([
      ['POST', '/trade/search/Mercenaries', poe1.fake.token],
      ['GET', `/trade/fetch/${IDS}?query=q`, poe1.fake.token],
      ['GET', '/trade/data/leagues', poe1.fake.token],
      // S16 R43: the league list answer reads the daemon's configured league (the open /status, no token).
      ['GET', '/status', undefined],
      ['GET', '/ninja/poe1/dense?league=Mercenaries', poe1.fake.token],
    ]);
    expect(poe1.seen[0]?.body).toBe(SEARCH_BODY);

    fixProfile('poe2');
    const poe2 = await rig();
    const today: ProxyAnswer[] = [];
    for (const ask of SEVEN) {
      today.push(await poe2.ask(ask));
    }

    // Today's map: only trade2 reaches the daemon; the PoE1 hosts and paths are refused.
    expect(today.map((a) => a.status)).toEqual([403, 403, 403, 403, 403, 403, 200]);
    expect(poe2.seen.map((s) => [s.method, s.path])).toEqual([['POST', '/trade2/search/poe2/X']]);
  });

  it('under poe1 the trade allow-list refuses api/trade/session and api/trade/data/stats with 403 and nothing sent, and passes exchange', async () => {
    fixProfile('poe1');
    const poe1 = await rig();

    const session = await poe1.ask({
      method: 'POST',
      url: `${GGG}/api/trade/session`,
      body: '{"poesessid":"0123456789abcdef0123456789abcdef"}',
    });
    const stats = await poe1.ask({ method: 'GET', url: `${GGG}/api/trade/data/stats` });
    const hidden = await poe1.ask({
      method: 'GET',
      url: `${GGG}/api/trade/search/x/../../session`,
    });
    const exchange = await poe1.ask({
      method: 'POST',
      url: `${GGG}/api/trade/exchange/Mercenaries`,
      body: '{"query":{"have":["chaos"],"want":["divine"]}}',
    });

    expect([session, stats, hidden, exchange].map((a) => a.status)).toEqual([403, 403, 403, 200]);
    expect(poe1.seen.map((s) => [s.method, s.path])).toEqual([
      ['POST', '/trade/exchange/Mercenaries'],
    ]);
  });

  it('under poe1 an encoded / or \\ inside a segment (search/%2e%2e%2fsession, search/%2e%2e%5csession) answers 403 with nothing sent, as the forms leaving the prefix do, and an allowed fetch reaches the daemon normalised with its query', async () => {
    fixProfile('poe1');
    const poe1 = await rig();
    const refused = [
      'search/%2e%2e%2fsession',
      'search/%2e%2e%5csession',
      'search/x%2F..%2F..%2Fsession',
      '../../status',
      '%2e%2e/%2E%2E/session',
      'search/x/../../session',
    ];

    const answers: ProxyAnswer[] = [];
    for (const rest of refused) {
      answers.push(await poe1.ask({ method: 'POST', url: `${GGG}/api/trade/${rest}`, body: '{}' }));
    }
    const fetched = await poe1.ask({
      method: 'GET',
      url: `${GGG}/api/trade/fetch/./${IDS}?query=q`,
    });

    expect(answers.map((a) => a.status)).toEqual([403, 403, 403, 403, 403, 403]);
    expect(fetched.status).toBe(200);
    expect(poe1.seen.map((s) => [s.method, s.path])).toEqual([
      ['GET', `/trade/fetch/${IDS}?query=q`],
    ]);
  });

  it("S16 R43, AC46: under poe2 EE2's league list answers only the daemon's configured and listed league, and GGG's list unchanged for a league it does not list", async () => {
    const entry = (id: string) => ({ id, realm: 'poe2', text: id });
    const site = JSON.stringify({ result: [entry('Standard'), entry('Runes of Aldur')] });
    let configured = 'Runes of Aldur';
    fixProfile('poe2');
    const list: FakeHandler = () => ({ status: 200, body: site });
    const status: FakeHandler = () => ({
      status: 200,
      body: JSON.stringify({ config: { poe2League: configured, poe1League: '' } }),
    });
    const poe2 = await rig({ 'GET /trade2/data/leagues': list, 'GET /status': status });
    const leagues = { method: 'GET', url: `${GGG}/api/trade2/data/leagues` } as const;

    const followed = await poe2.ask(leagues);
    configured = 'Night League';
    const unlisted = await poe2.ask(leagues);

    expect([followed.status, followed.body]).toEqual([
      200,
      JSON.stringify({ result: [entry('Runes of Aldur')] }),
    ]);
    expect([unlisted.status, unlisted.body]).toEqual([200, site]);
  });
});
