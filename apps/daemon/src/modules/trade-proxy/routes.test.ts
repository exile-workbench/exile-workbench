// @layer module. S6 R24 (AC23, AC24): the /trade2 routes over the real S3 client with a fake bank, transport, session and archive.
import { readFixture } from '@exile-workbench/config/testing';
import {
  ID_MAX_LENGTH,
  ListingIdSchema,
  parseJson,
  QueryIdSchema,
} from '@exile-workbench/contracts';
import {
  createTrade2Client,
  type Trade2Client,
  type TransportFailure,
  type TransportRequest,
  type TransportResponse,
} from '@exile-workbench/trade';
import { fastify, type FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FORBIDDEN_ORIGIN, MISDIRECTED, UNAUTHORIZED } from '../../http/guards.ts';
import { createServer } from '../../http/server.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { NOT_SECURABLE_MESSAGE, ONE_SENDER_MESSAGE } from './error-map.ts';
import { PROXY_BODY_CAP_BYTES, registerTradeProxyRoutes } from './routes.ts';

const LEAGUE = 'Forbidden Rites';
const SEARCH_PATH = `/trade2/search/${encodeURIComponent(LEAGUE)}`;
const JSON_HEADERS = { 'content-type': 'application/json' } as const;
// inject() binds no port: the guards only compare the Host header with it.
const GUARD_PORT = 17861;
const GUARD_TOKEN = 'a1'.repeat(32);

const TapeSchema = z.looseObject({
  requestBody: z.unknown(),
  status: z.int(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
});

const tape = (name: string): z.infer<typeof TapeSchema> => {
  const parsed = parseJson(
    readFixture(`packages/contracts/fixtures/trade2/${name}`),
    TapeSchema,
    name,
  );
  if (!parsed.ok) {
    throw new Error(`${name} does not parse`);
  }
  return parsed.value;
};

type Grant = Awaited<ReturnType<Parameters<typeof createTrade2Client>[0]['acquire']>>;
type Sent = Awaited<ReturnType<Parameters<typeof createTrade2Client>[0]['transport']['send']>>;

type Rig = {
  readonly app: FastifyInstance;
  readonly grants: () => number;
  readonly sent: readonly TransportRequest[];
  readonly advance: (ms: number) => void;
};

type RigOptions = {
  readonly grant?: Grant;
  readonly answer?: (req: TransportRequest) => Sent;
  readonly session?: boolean;
  readonly client?: boolean;
  readonly rateHeaders?: (family: string) => Readonly<Record<string, string>>;
};

const ok = (status: number, body: string): Sent => {
  const value: TransportResponse = {
    status,
    headers: JSON_HEADERS,
    body: new TextEncoder().encode(body),
  };
  return { ok: true, value };
};

const failed = (cause: TransportFailure['cause']): Sent => ({
  ok: false,
  error: { kind: 'transport', cause, status: null, detail: cause, retryAfterMs: 5000 },
});

const rig = async (options: RigOptions = {}): Promise<Rig> => {
  let grants = 0;
  let mono = 1_000;
  const sent: TransportRequest[] = [];
  let sequence = 0;
  const client: Trade2Client = createTrade2Client({
    acquire: async () => {
      grants += 1;
      return Promise.resolve(options.grant ?? { kind: 'granted' });
    },
    observe: () => undefined,
    transport: {
      identity: { id: 'own', account: null, exit: 'direct' },
      send: async (req) => {
        sent.push(req);
        return Promise.resolve((options.answer ?? (() => ok(200, tape('r3.json').body)))(req));
      },
    },
    session: async () =>
      Promise.resolve(
        options.session === false
          ? { ok: false, error: 'missing' }
          : { ok: true, value: 'fixture-session-value-0123456789' },
      ),
    appendRecord: async () =>
      Promise.resolve({ ok: true, value: { file: 'archive/x.jsonl', offset: 0, length: 1 } }),
    archiveWritable: async () => Promise.resolve(true),
    clock: {
      mono: { now: () => mono, setTimer: () => () => undefined },
      wall: { now: () => 1_800_000_000_000 },
    },
    rng: () => {
      sequence += 1;
      return `record-${String(sequence)}`;
    },
    userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
    log: { warn: () => undefined },
  });
  const app = useZodProvider(fastify());
  await registerTradeProxyRoutes(app, {
    client: () => (options.client === false ? undefined : client),
    league: () => LEAGUE,
    rateHeaders: options.rateHeaders ?? (() => ({})),
  });
  return {
    app,
    grants: () => grants,
    sent,
    advance: (ms) => {
      mono += ms;
    },
  };
};

const searchBody = (option: string): string => {
  const body = z
    .looseObject({ query: z.looseObject({ status: z.looseObject({ option: z.string() }) }) })
    .parse(tape('r3.json').requestBody);
  return JSON.stringify({ ...body, query: { ...body.query, status: { option } } });
};

const post = async (r: Rig, path: string, payload: string) =>
  r.app.inject({ method: 'POST', url: path, headers: JSON_HEADERS, payload });

const errorOf = (payload: string): unknown => {
  const parsed = parseJson(payload, z.unknown(), 'answer');
  if (!parsed.ok) {
    throw new Error('the answer is not JSON');
  }
  return parsed.value;
};

describe('trade-proxy routes', () => {
  it('the forwarded body is bounded (TS-MOD-26): a securable body padded to 65536 bytes passes the same bytes, one byte more is 413 before any grant', async () => {
    expect(PROXY_BODY_CAP_BYTES).toBe(65_536);
    const body = searchBody('securable');
    const atCap = `${body}${' '.repeat(PROXY_BODY_CAP_BYTES - body.length)}`;
    const r = await rig();
    const passed = await post(r, SEARCH_PATH, atCap);
    expect(passed.statusCode).toBe(200);
    expect(r.sent.map((req) => req.body)).toEqual([atCap]);
    const over = await post(r, SEARCH_PATH, `${atCap} `);
    expect([over.statusCode, errorOf(over.payload)]).toEqual([
      413,
      { error: { code: 2, message: 'request body too large' } },
    ]);
    expect(r.sent).toHaveLength(1);
    await r.app.close();
  });

  it('a securable body for the configured league passes the same bytes, online is 400 with 0 grants, another league 400 before any grant, a bank refusal of 3000 ms is 429 Retry-After 3, the guard block 503, and every other row of the table answers its status and error code', async () => {
    const passed = await rig();
    const securable = await post(passed, SEARCH_PATH, searchBody('securable'));
    expect(securable.statusCode).toBe(200);
    expect(securable.headers['content-type']).toMatch(/^application\/json(;|)/);
    // R24: S3 hands back the parsed answer, so the bytes are JSON.stringify of it: GGG's members, S1's key order.
    expect(errorOf(securable.payload)).toEqual(errorOf(tape('r3.json').body));
    expect(passed.sent).toHaveLength(1);
    expect(passed.sent[0]?.body).toBe(searchBody('securable'));
    await passed.app.close();

    const online = await rig();
    const refusedOnline = await post(online, SEARCH_PATH, searchBody('online'));
    expect(refusedOnline.statusCode).toBe(400);
    expect(errorOf(refusedOnline.payload)).toEqual({
      error: { code: 2, message: NOT_SECURABLE_MESSAGE },
    });
    expect(online.grants()).toBe(0);
    const other = await post(online, '/trade2/exchange/Standard', searchBody('securable'));
    expect(other.statusCode).toBe(400);
    expect(errorOf(other.payload)).toEqual({
      error: { code: 2, message: `this overlay prices ${LEAGUE} only` },
    });
    expect(online.grants()).toBe(0);
    expect(online.sent).toHaveLength(0);
    await online.app.close();

    const rows: readonly {
      readonly options: RigOptions;
      readonly payload?: string;
      readonly status: number;
      readonly code: number;
      readonly message?: string;
      readonly retryAfter?: string;
    }[] = [
      {
        options: { grant: { kind: 'refused', reason: 'gated', retryAfterMs: 3000 } },
        status: 429,
        code: 3,
        retryAfter: '3',
      },
      {
        options: { answer: () => failed('one-sender') },
        status: 503,
        code: 1,
        message: ONE_SENDER_MESSAGE,
      },
      {
        options: { grant: { kind: 'stopped' } },
        status: 503,
        code: 1,
        message: 'service stopping',
      },
      { options: { session: false }, status: 401, code: 6, message: 'trade session refused' },
      { options: { answer: () => failed('network') }, status: 502, code: 1, message: 'network' },
      {
        options: { answer: () => ok(400, '{"error":{"code":2,"message":"Invalid query"}}') },
        status: 400,
        code: 2,
        message: 'Invalid query',
      },
      { options: {}, payload: 'not json', status: 400, code: 2 },
      { options: { client: false }, status: 503, code: 1, message: 'trade module off' },
      { options: {}, payload: `"${'a'.repeat(PROXY_BODY_CAP_BYTES)}"`, status: 413, code: 2 },
    ];
    for (const row of rows) {
      const r = await rig(row.options);
      const res = await post(r, SEARCH_PATH, row.payload ?? searchBody('securable'));
      expect(res.statusCode, JSON.stringify(row)).toBe(row.status);
      expect(res.headers['content-type']).toMatch(/^application\/json(;|)/);
      const body = z
        .strictObject({ error: z.strictObject({ code: z.int(), message: z.string() }) })
        .parse(errorOf(res.payload));
      expect(body.error.code).toBe(row.code);
      if (row.message !== undefined) {
        expect(body.error.message).toBe(row.message);
      }
      expect(res.headers['retry-after']).toBe(row.retryAfter);
      await r.app.close();
    }
  });

  it('TS-MOD-24: the guards answer a /trade2 caller 401, 403 and 421 with their bodies, never a 500 from the 4xx schema', async () => {
    const app = createServer({
      port: GUARD_PORT,
      token: GUARD_TOKEN,
      logger: pino({ level: 'silent' }),
    });
    await registerTradeProxyRoutes(app, {
      client: () => undefined,
      league: () => LEAGUE,
      rateHeaders: () => ({}),
    });
    const host = `127.0.0.1:${String(GUARD_PORT)}`;
    const answer = async (headers: Readonly<Record<string, string>>) => {
      const res = await app.inject({ method: 'POST', url: SEARCH_PATH, headers, payload: '{}' });
      const body: unknown = res.json();
      return [res.statusCode, body] as const;
    };

    try {
      expect(await answer({ ...JSON_HEADERS, host })).toEqual([401, UNAUTHORIZED]);
      expect(await answer({ ...JSON_HEADERS, host, origin: 'http://evil.example' })).toEqual([
        403,
        FORBIDDEN_ORIGIN,
      ]);
      expect(await answer({ ...JSON_HEADERS, host: 'example.com' })).toEqual([421, MISDIRECTED]);
    } finally {
      await app.close();
    }
  });
});

// GGG's last rate state per family, as the trade module's tap hands it over (the r5 tape's fetch headers).
const FETCH_RATE = {
  'x-rate-limit-policy': 'trade-fetch-request-limit',
  'x-rate-limit-rules': 'Account,Ip',
  'x-rate-limit-account': '6:4:10',
  'x-rate-limit-account-state': '1:4:0',
} as const;
const rateOf = (family: string): Readonly<Record<string, string>> =>
  family === 'fetch' ? FETCH_RATE : { 'x-rate-limit-policy': `trade-${family}-request-limit` };

describe('trade-proxy fetch and rate headers', () => {
  it("EE2's real fetch of 10 ids (649 characters of ids) answers 200 with the 10 listings and GGG's fetch rate headers", async () => {
    const fetchTape = tape('r5.json');
    const r = await rig({ answer: () => ok(200, fetchTape.body), rateHeaders: rateOf });
    const path = z.string().parse(Reflect.get(fetchTape, 'path'));
    const res = await r.app.inject({
      method: 'GET',
      url: path.replace('/api/trade2/', '/trade2/'),
    });
    expect(res.statusCode).toBe(200);
    const body = z.strictObject({ result: z.array(z.unknown()) }).parse(errorOf(res.payload));
    expect(body.result).toHaveLength(10);
    expect(r.sent).toHaveLength(1);
    for (const [name, value] of Object.entries(FETCH_RATE)) {
      expect(res.headers[name], name).toBe(value);
    }
    await r.app.close();
  });

  // One chunk of 10 at most: two chunks in a row could outlast the overlay's trade hop (in-game 01.11 D4).
  it('the fetch path and query id bounds are derived from ListingId and QueryId (TS-MOD-26): ten longest ids and the longest query id reach the client, one character more of either is 400 in GGG shape before any grant', async () => {
    const r = await rig();
    const id = (n: number): string => `${String(n)}${'a'.repeat(ID_MAX_LENGTH.listingId - 1)}`;
    const query = 'q'.repeat(ID_MAX_LENGTH.queryId);
    // The longest values the client's own schemas take, one character more refused by them.
    expect(ListingIdSchema.safeParse(id(0)).success).toBe(true);
    expect(ListingIdSchema.safeParse(`${id(0)}a`).success).toBe(false);
    expect(QueryIdSchema.safeParse(query).success).toBe(true);
    expect(QueryIdSchema.safeParse(`${query}q`).success).toBe(false);
    const ids = Array.from({ length: 10 }, (_, n) => id(n)).join(',');
    const fetch = async (path: string, q: string) =>
      r.app.inject({ method: 'GET', url: `${path}?query=${q}`, headers: JSON_HEADERS });
    const longest = await fetch(`/trade2/fetch/${ids}`, query);
    expect(longest.statusCode).not.toBe(400);
    expect(r.sent).toHaveLength(1);
    // The route's schema refuses them in GGG's error shape, before the client's own id checks see the text.
    const refused = await Promise.all([
      fetch(`/trade2/fetch/${ids}a`, 'q'),
      fetch(`/trade2/fetch/${ids}`, `${query}q`),
    ]);
    const gggError = z.strictObject({
      error: z.strictObject({ code: z.literal(2), message: z.string() }),
    });
    expect(
      refused.map((res) => [
        res.statusCode,
        gggError.parse(errorOf(res.payload)).error.message.split(' ')[0],
      ]),
    ).toEqual([
      [400, 'params/*'],
      [400, 'querystring/query'],
    ]);
    expect(r.sent).toHaveLength(1);
    await r.app.close();
  });
  it('a fetch of 10 ids (649 characters of ids) answers 200 with 10 listings from one chunk; 11 ids is 400 before any grant', async () => {
    const fetchTape = tape('r5.json');
    const listings = z
      .strictObject({ result: z.array(z.looseObject({ id: z.string() })) })
      .parse(errorOf(fetchTape.body)).result;
    // Each chunk answers the r5 listings under the ids it asked.
    const echo = (req: TransportRequest): Sent => {
      const asked = (req.path.split('/').pop() ?? '').split('?')[0]?.split(',') ?? [];
      const result = asked.map((id, i) => ({ ...listings[i % listings.length], id }));
      return ok(200, JSON.stringify({ result }));
    };
    const query = z.string().parse(Reflect.get(fetchTape, 'path')).split('?')[1] ?? '';
    const idsOf = (n: number): string =>
      Array.from({ length: n }, (_, i) => i.toString(16).padStart(64, 'a')).join(',');
    const r = await rig({ answer: echo });
    const res = await r.app.inject({ method: 'GET', url: `/trade2/fetch/${idsOf(10)}?${query}` });
    expect(res.statusCode).toBe(200);
    const body = z.strictObject({ result: z.array(z.unknown()) }).parse(errorOf(res.payload));
    expect(body.result).toHaveLength(10);
    expect(r.sent).toHaveLength(1);
    const over = await r.app.inject({ method: 'GET', url: `/trade2/fetch/${idsOf(11)}?${query}` });
    expect(over.statusCode).toBe(400);
    expect(errorOf(over.payload)).toEqual({
      error: { code: 2, message: 'at most 10 ids per fetch' },
    });
    expect(r.grants()).toBe(1);
    expect(r.sent).toHaveLength(1);
    await r.app.close();
  });

  it('every answer, a refusal included, carries the rate headers of its own family', async () => {
    const passed = await rig({ rateHeaders: rateOf });
    const search = await post(passed, SEARCH_PATH, searchBody('securable'));
    expect(search.statusCode).toBe(200);
    expect(search.headers['x-rate-limit-policy']).toBe('trade-search-request-limit');
    const data = await passed.app.inject({ method: 'GET', url: '/trade2/data/leagues' });
    expect(data.headers['x-rate-limit-policy']).toBe('trade-trade-data-request-limit');
    await passed.app.close();

    const refused = await rig({
      grant: { kind: 'refused', reason: 'gated', retryAfterMs: 3000 },
      rateHeaders: rateOf,
    });
    const limited = await post(refused, SEARCH_PATH, searchBody('securable'));
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('3');
    expect(limited.headers['x-rate-limit-policy']).toBe('trade-search-request-limit');
    await refused.app.close();
  });
});

describe('trade-proxy data', () => {
  it('/trade2/data/stats asked twice within 3600000 ms sends one request through S3', async () => {
    const stats = readFixture('packages/contracts/fixtures/trade2/data-stats.json');
    const r = await rig({ answer: () => ok(200, stats) });
    const first = await r.app.inject({ method: 'GET', url: '/trade2/data/stats' });
    r.advance(3_599_999);
    const second = await r.app.inject({ method: 'GET', url: '/trade2/data/stats' });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.payload).toBe(first.payload);
    expect(r.sent).toEqual([{ method: 'GET', path: '/api/trade2/data/stats', body: null }]);
    const unknown = await r.app.inject({ method: 'GET', url: '/trade2/data/filters' });
    expect(unknown.statusCode).toBe(404);
    expect(r.sent).toHaveLength(1);
    await r.app.close();
  });
});
