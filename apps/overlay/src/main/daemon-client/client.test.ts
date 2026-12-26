// @layer unit. S6 R26, R27: the daemon client names only 127.0.0.1, carries the token only in X-APT-Token, times hops but /price, and re-reads the token once on a 401; fake fetch, file read and deadline.
import { TRADE2_CLICK_CALL_BOUND_MS, type Result } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createDaemonClient, type DaemonClientDeps } from './client.ts';

const OLD = 'a'.repeat(64);
const NEW = 'b'.repeat(64);
const DATA_DIR = 'C:\\ew-data';
const PORT = 17860;

type Sent = { readonly url: string; readonly init: RequestInit; readonly timeoutMs: number | null };

const headerOf = (init: RequestInit, name: string): string | null =>
  new Headers(init.headers).get(name);

/** A fake world: the token file's successive contents, the daemon's reply per request, every request and log line recorded. */
const fakeWorld = (setup: {
  readonly files: readonly string[];
  readonly reply: (sent: Sent) => Response | Error;
}) => {
  const sent: Sent[] = [];
  const reads: string[] = [];
  const lines: string[] = [];
  const signals = new Map<AbortSignal, number>();
  const deadlines: number[] = [];
  const readText = (path: string): Result<string, string> => {
    reads.push(path);
    const text = setup.files[Math.min(reads.length, setup.files.length) - 1];
    return text === undefined ? { ok: false, error: 'ENOENT' } : { ok: true, value: text };
  };
  const deps: DaemonClientDeps = {
    fetch: async (url, init) => {
      const timeoutMs = init.signal ? (signals.get(init.signal) ?? null) : null;
      const record = { url, init, timeoutMs };
      sent.push(record);
      const reply = setup.reply(record);
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
    },
    timeout: (ms) => {
      const signal = new AbortController().signal;
      signals.set(signal, ms);
      deadlines.push(ms);
      return signal;
    },
  };
  const client = createDaemonClient(
    { dataDir: DATA_DIR, port: PORT, log: (line) => lines.push(line), readText },
    deps,
  );
  return { client, sent, reads, lines, deadlines };
};

const json = (status: number, body: string): Response =>
  new Response(body, { status, headers: { 'content-type': 'application/json' } });

const UNAUTHORIZED = '{"ok":false,"error":"missing or wrong X-APT-Token"}';

describe('daemon client', () => {
  it('it names only 127.0.0.1, sends the token in X-APT-Token, never in a URL or log line, uses no timeout on /price and 10000 ms elsewhere', async () => {
    const world = fakeWorld({
      files: [OLD],
      reply: ({ url }) => {
        if (url.endsWith('/shutdown')) {
          return new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') });
        }
        return url.includes('/trade2/') ? json(401, UNAUTHORIZED) : json(200, '{"ok":true}');
      },
    });
    const priceBody = '{"game":"poe2","itemText":"Rarity: Rare","unit":"exalted"}';
    const searchBody = '{"query":{"status":{"option":"securable"}}}';

    const price = await world.client.price(priceBody);
    await world.client.status();
    await world.client.trade2('POST', 'search/Rise%20of%20the%20Abyssal?x=1', searchBody);
    await world.client.presence({ running: true, atMs: 5, game: 'poe2' });
    const down = await world.client.shutdown();

    expect(price).toEqual({
      kind: 'answer',
      status: 200,
      body: '{"ok":true}',
      contentType: 'application/json',
      retryAfter: null,
      rateHeaders: {},
    });
    expect(down).toEqual({ kind: 'unreachable', cause: 'fetch failed: connect ECONNREFUSED' });
    expect(world.sent.map(({ url, init }) => `${String(init.method)} ${url}`)).toEqual([
      'POST http://127.0.0.1:17860/price',
      'GET http://127.0.0.1:17860/status',
      'POST http://127.0.0.1:17860/trade2/search/Rise%20of%20the%20Abyssal?x=1',
      'POST http://127.0.0.1:17860/trade2/search/Rise%20of%20the%20Abyssal?x=1',
      'POST http://127.0.0.1:17860/game/presence',
      'POST http://127.0.0.1:17860/shutdown',
    ]);
    expect(world.sent.map(({ init }) => headerOf(init, 'x-apt-token'))).toEqual([
      OLD,
      null,
      OLD,
      OLD,
      OLD,
      OLD,
    ]);
    expect(world.sent.map(({ init }) => init.body ?? null)).toEqual([
      priceBody,
      null,
      searchBody,
      searchBody,
      '{"running":true,"atMs":5,"game":"poe2"}',
      null,
    ]);
    // The trade hop outlasts the daemon's longest click call plus 5000 ms, past the 37 s wait seen in game (in-game 01.11 D4).
    const tradeMs = TRADE2_CLICK_CALL_BOUND_MS + 5000;
    expect(tradeMs).toBeGreaterThan(37_421);
    expect(world.sent.map(({ init, timeoutMs }) => [init.signal ?? null, timeoutMs])).toEqual([
      [null, null],
      [expect.any(AbortSignal), 10_000],
      [expect.any(AbortSignal), tradeMs],
      [expect.any(AbortSignal), tradeMs],
      [expect.any(AbortSignal), 10_000],
      [expect.any(AbortSignal), 10_000],
    ]);
    expect(world.lines.length).toBeGreaterThan(0);
    for (const text of [...world.sent.map(({ url }) => url), ...world.lines]) {
      expect(text).not.toContain(OLD);
    }
  });
});

describe('token cache', () => {
  it('a 401 clears the cache, the file is re-read once, then the refusal shows', async () => {
    const rotated = fakeWorld({
      files: [OLD, NEW],
      reply: ({ init }) =>
        headerOf(init, 'x-apt-token') === NEW ? json(200, '{"ok":true}') : json(401, UNAUTHORIZED),
    });
    const healed = await rotated.client.presence({ running: false, atMs: 1 });
    await rotated.client.presence({ running: false, atMs: 2 });
    expect(healed).toMatchObject({ kind: 'answer', status: 200 });
    expect(rotated.reads).toEqual([`${DATA_DIR}\\daemon-token`, `${DATA_DIR}\\daemon-token`]);
    expect(rotated.sent.map(({ init }) => headerOf(init, 'x-apt-token'))).toEqual([OLD, NEW, NEW]);

    const refused = fakeWorld({ files: [OLD, NEW], reply: () => json(401, UNAUTHORIZED) });
    const refusal = await refused.client.price('{}');
    expect(refusal).toEqual({
      kind: 'answer',
      status: 401,
      body: UNAUTHORIZED,
      contentType: 'application/json',
      retryAfter: null,
      rateHeaders: {},
    });
    expect(refused.reads).toHaveLength(2);
    expect(refused.sent).toHaveLength(2);

    const malformed = fakeWorld({ files: [`${OLD}\n`], reply: () => json(200, '{}') });
    expect(await malformed.client.shutdown()).toEqual({
      kind: 'no-token',
      cause: 'daemon token file is not 64 lower-case hex characters',
    });
    expect(malformed.sent).toHaveLength(0);
  });

  it('ninjaEe2 namespace-map and overview carry the token, re-read it once on a 401 and answer unreachable on a dropped socket', async () => {
    const world = fakeWorld({
      files: [OLD, NEW],
      reply: ({ url, init }) => {
        if (url.includes('Dropped')) {
          return new TypeError('fetch failed', { cause: new Error('socket hang up') });
        }
        return headerOf(init, 'x-apt-token') === OLD && url.includes('overview')
          ? json(401, UNAUTHORIZED)
          : json(200, '{"schemaVersion":1}');
      },
    });

    const map = await world.client.ninjaEe2('namespace-map');
    const overview = await world.client.ninjaEe2('overview?league=Forbidden%20Rites');
    const dropped = await world.client.ninjaEe2('overview?league=Dropped');

    expect(map.kind === 'answer' ? [map.status, map.body] : map).toEqual([
      200,
      '{"schemaVersion":1}',
    ]);
    expect(overview.kind === 'answer' ? overview.status : overview).toBe(200);
    expect(dropped).toEqual({ kind: 'unreachable', cause: 'fetch failed: socket hang up' });
    expect(
      world.sent.map(({ url, init, timeoutMs }) => [
        `${String(init.method)} ${url}`,
        headerOf(init, 'x-apt-token'),
        timeoutMs,
      ]),
    ).toEqual([
      ['GET http://127.0.0.1:17860/ninja/ee2/namespace-map', OLD, 10_000],
      ['GET http://127.0.0.1:17860/ninja/ee2/overview?league=Forbidden%20Rites', OLD, 10_000],
      ['GET http://127.0.0.1:17860/ninja/ee2/overview?league=Forbidden%20Rites', NEW, 10_000],
      ['GET http://127.0.0.1:17860/ninja/ee2/overview?league=Dropped', NEW, 10_000],
    ]);
    expect(world.reads).toHaveLength(2);
  });
});

describe('daemon client screen read', () => {
  it('S39 R21: the press goes to /vision/read with the token and a deadline, and a press given up ends the request', async () => {
    const world = fakeWorld({ files: [OLD], reply: () => json(200, '{"kind":"not-sure"}') });
    const gone = new AbortController();
    const body = '{"game":"poe2","cursor":{"x":1,"y":2}}';

    const answer = await world.client.readScreen(body, gone.signal);

    expect(answer).toMatchObject({ kind: 'answer', status: 200 });
    const [sent] = world.sent;
    expect(sent?.url).toBe('http://127.0.0.1:17860/vision/read');
    expect(sent?.init).toMatchObject({ method: 'POST', body });
    expect(headerOf(sent?.init ?? {}, 'x-apt-token')).toBe(OLD);
    expect(sent?.init.signal?.aborted).toBe(false);
    gone.abort();
    expect(sent?.init.signal?.aborted).toBe(true);
  });
});

describe('daemon client settings', () => {
  it('settings, putSettings, leagues and account send x-apt-token with no token in a URL, the PUT body is the JSON of its argument, and hubUrl and configureUrl for port 17860', async () => {
    let calls = 0;
    const world = fakeWorld({
      files: [OLD, NEW],
      // The first PUT answers 401: the token file is re-read once and the PUT sent again.
      reply: ({ init }) => {
        calls += 1;
        return init.method === 'PUT' && calls === 2
          ? json(401, UNAUTHORIZED)
          : json(200, '{"ok":true}');
      },
    });
    const trade = { poe2League: 'Forbidden Rites', ownAccounts: ['Me#1234'] };

    await world.client.settings();
    const put = await world.client.putSettings('trade', trade);
    await world.client.leagues();
    await world.client.account();

    expect(put).toMatchObject({ kind: 'answer', status: 200 });
    expect(
      world.sent.map(({ url, init, timeoutMs }) => [
        `${String(init.method)} ${url}`,
        headerOf(init, 'x-apt-token'),
        timeoutMs,
      ]),
    ).toEqual([
      ['GET http://127.0.0.1:17860/settings', OLD, 10_000],
      ['PUT http://127.0.0.1:17860/settings/trade', OLD, 10_000],
      ['PUT http://127.0.0.1:17860/settings/trade', NEW, 10_000],
      ['GET http://127.0.0.1:17860/trade2/data/leagues', NEW, 10_000],
      ['GET http://127.0.0.1:17860/trade2/account', NEW, 10_000],
    ]);
    expect(world.sent.filter(({ url }) => url.includes(OLD) || url.includes(NEW))).toEqual([]);
    const sentPut = world.sent[1]?.init ?? {};
    expect(sentPut.body).toBe(JSON.stringify(trade));
    expect(headerOf(sentPut, 'content-type')).toBe('application/json');
    expect(world.client.hubUrl).toBe('http://127.0.0.1:17860/hub/');
    expect(world.client.configureUrl).toBe('http://127.0.0.1:17860/hub/launcher.html');
  });

  it('S21 R9, R16: the ask id goes as x-ew-ask beside x-ew-caller, none without one, and the bus URL is the same port on ws', async () => {
    const world = fakeWorld({ files: [OLD], reply: () => json(200, '{"ok":true}') });
    await world.client.price('{}', { caller: 'panel', ask: '0123456789abcdef' });
    await world.client.price('{}');

    expect(world.sent.map(({ init }) => headerOf(init, 'x-ew-ask'))).toEqual([
      '0123456789abcdef',
      null,
    ]);
    expect(world.sent.map(({ init }) => headerOf(init, 'x-ew-caller'))).toEqual(['panel', null]);
    expect(world.client.busUrl).toBe('ws://127.0.0.1:17860/bus');
  });
});

/** A fake clock for hop deadlines: each signal aborts once `advance` reaches its due time; no timer runs. */
const fakeDeadlines = () => {
  let now = 0;
  const due: { readonly at: number; readonly controller: AbortController }[] = [];
  return {
    timeout: (ms: number): AbortSignal => {
      const controller = new AbortController();
      due.push({ at: now + ms, controller });
      return controller.signal;
    },
    advance: async (ms: number): Promise<void> => {
      now += ms;
      for (const entry of due) {
        if (entry.at <= now) {
          entry.controller.abort();
        }
      }
      await Promise.resolve();
    },
  };
};

describe('daemon client PoE1 hops', () => {
  it('trade and ninjaPoe1Dense send the token in X-APT-Token only, pass rate headers and retry-after unchanged, and a hanging dense hop fails at 10000 ms on the fake clock', async () => {
    const rate = {
      'x-rate-limit-policy': 'trade-search-request-limit',
      'x-rate-limit-ip': '8:10:60',
      'x-rate-limit-ip-state': '9:10:60',
    };
    const world = fakeWorld({
      files: [OLD],
      reply: () =>
        new Response('{"error":{"code":3}}', {
          status: 429,
          headers: {
            'content-type': 'application/json',
            'retry-after': '60',
            'set-cookie': 'x=1',
            ...rate,
          },
        }),
    });
    const body = '{"query":{"status":{"option":"securable"}}}';

    const search = await world.client.trade('POST', 'search/Mercenaries', body);
    const dense = await world.client.ninjaPoe1Dense('Mercenaries HC');

    for (const answer of [search, dense]) {
      expect(answer).toEqual({
        kind: 'answer',
        status: 429,
        body: '{"error":{"code":3}}',
        contentType: 'application/json',
        retryAfter: '60',
        rateHeaders: rate,
      });
    }
    expect(world.sent.map(({ url, init, timeoutMs }) => [init.method, url, timeoutMs])).toEqual([
      [
        'POST',
        'http://127.0.0.1:17860/trade/search/Mercenaries',
        TRADE2_CLICK_CALL_BOUND_MS + 5000,
      ],
      ['GET', 'http://127.0.0.1:17860/ninja/poe1/dense?league=Mercenaries%20HC', 10_000],
    ]);
    expect(world.sent.map(({ init }) => headerOf(init, 'x-apt-token'))).toEqual([OLD, OLD]);
    expect(world.sent.map(({ init }) => init.body ?? null)).toEqual([body, null]);
    for (const { url } of world.sent) {
      expect(url).not.toContain(OLD);
    }

    // A dense hop the daemon never answers: the hop's own deadline ends it, on the fake clock.
    const clock = fakeDeadlines();
    const hanging = createDaemonClient(
      {
        dataDir: DATA_DIR,
        port: PORT,
        log: () => undefined,
        readText: () => ({ ok: true, value: OLD }),
      },
      {
        fetch: async (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => {
              reject(new Error('The operation was aborted due to timeout'));
            });
          }),
        timeout: clock.timeout,
      },
    );
    let settled: unknown = 'pending';
    const hop = hanging.ninjaPoe1Dense('Mercenaries').then((answer) => {
      settled = answer;
    });
    await clock.advance(9_999);
    expect(settled).toBe('pending');
    await clock.advance(1);
    await hop;
    expect(settled).toEqual({
      kind: 'unreachable',
      cause: 'The operation was aborted due to timeout',
    });
  });
});

describe('daemon client waystone', () => {
  it('S20 R32: the ask goes to /pob/waystone with the token and a deadline over a whole measurement', async () => {
    const world = fakeWorld({ files: [OLD], reply: () => json(200, '{"status":"no-build"}') });
    const { signal } = new AbortController();

    await world.client.waystone('{"itemText":"x"}', signal);

    expect(
      world.sent.map(({ url, init }) => [url, init.body, headerOf(init, 'x-apt-token')]),
    ).toEqual([['http://127.0.0.1:17860/pob/waystone', '{"itemText":"x"}', OLD]]);
    expect(world.deadlines).toEqual([120_000]);
  });
});
