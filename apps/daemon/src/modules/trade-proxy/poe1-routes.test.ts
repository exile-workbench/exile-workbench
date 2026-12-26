// @layer module. S22 R10-R12 (AC9, AC10): the /trade/* routes over the real PoE1 client with a fake bank, transport, session and archive.
import { parseJson, type Family } from '@exile-workbench/contracts';
import {
  createTradeClient,
  type Grant,
  type Poe1TradeClient,
  type TransportRequest,
  type TransportResponse,
} from '@exile-workbench/trade';
import { tapeAnswer } from '@exile-workbench/trade/testing';
import { fastify, type FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { useZodProvider } from '../../http/zod-provider.ts';
import { NOT_SECURABLE_MESSAGE } from './error-map.ts';
import { registerPoe1TradeRoutes } from './routes.ts';

const JSON_HEADERS = { 'content-type': 'application/json' } as const;
const TRADE = 'packages/contracts/fixtures/trade/';
// The search fixture's first two ids and its query id: the fetch fixture answers them.
const FETCH_IDS = [
  'a1b2c3d4e5f6071829304a5b6c7d8e9f00112233445566778899aabbccddeeff',
  '0f1e2d3c4b5a69788796a5b4c3d2e1f00ffeeddccbbaa99887766554433221100',
].join(',');
const FETCH_QUERY = 'Qm4rXk7bT';

const answerOf = (name: string): TransportResponse => tapeAnswer(`${TRADE}${name}`);

// The answer by path: PoE1's leagues list, fetch or search tape.
const byPath = (req: TransportRequest): TransportResponse => {
  if (req.path.startsWith('/api/leagues')) {
    return answerOf('poe1-leagues.json');
  }
  return answerOf(
    req.path.startsWith('/api/trade/fetch/') ? 'poe1-fetch.json' : 'poe1-search.json',
  );
};

type Rig = {
  readonly app: FastifyInstance;
  readonly grants: Family[];
  readonly sent: TransportRequest[];
};

const rig = async (o: { readonly league: string | null; readonly grant?: Grant }): Promise<Rig> => {
  const grants: Family[] = [];
  const sent: TransportRequest[] = [];
  const sequence = { n: 0 };
  const client: Poe1TradeClient = createTradeClient(
    {
      acquire: async (req) => {
        grants.push(req.family);
        return Promise.resolve(o.grant ?? { kind: 'granted' });
      },
      observe: () => undefined,
      transport: {
        identity: { id: 'own', account: null, exit: 'direct' },
        send: async (req) => {
          sent.push(req);
          return Promise.resolve({ ok: true, value: byPath(req) });
        },
      },
      session: async () => Promise.resolve({ ok: true, value: 'fixture-session-value-0123456789' }),
      appendRecord: async () =>
        Promise.resolve({ ok: true, value: { file: 'archive/x.jsonl', offset: 0, length: 1 } }),
      archiveWritable: async () => Promise.resolve(true),
      clock: {
        mono: { now: () => 1_000, setTimer: () => () => undefined },
        wall: { now: () => 1_800_000_000_000 },
      },
      rng: () => {
        sequence.n += 1;
        return `record-${String(sequence.n)}`;
      },
      userAgent: 'ExileWorkbench/0.0.0 (contact: user@example.com)',
      log: { warn: () => undefined },
    },
    { game: 'poe1' },
  );
  const app = useZodProvider(fastify());
  await registerPoe1TradeRoutes(app, {
    client: () => client,
    league: () => o.league,
    // R12: each family's last headers, named by family so the route's family shows.
    rateHeaders: (family) => ({ 'x-rate-limit-policy': `trade-${family}-request-limit` }),
  });
  return { app, grants, sent };
};

const searchBody = (option: string): string =>
  JSON.stringify({ query: { status: { option }, type: 'Opal Ring' }, sort: { price: 'asc' } });

const post = async (r: Rig, url: string, payload: string) =>
  r.app.inject({ method: 'POST', url, headers: JSON_HEADERS, payload });

const jsonOf = (payload: string): unknown => {
  const parsed = parseJson(payload, z.unknown(), 'answer');
  if (!parsed.ok) {
    throw new Error('the answer is not JSON');
  }
  return parsed.value;
};

const bodyOf = (name: string): unknown => jsonOf(new TextDecoder().decode(answerOf(name).body));

const hexId = (n: number): string => n.toString(16).padStart(64, '0');

describe('AC9: the /trade routes with poe1League Mercenaries', () => {
  it("a securable search answers 200 with the parsed answer and the search family's rate headers after one search grant", async () => {
    const r = await rig({ league: 'Mercenaries' });

    const securable = await post(r, '/trade/search/Mercenaries', searchBody('securable'));

    expect(securable.statusCode).toBe(200);
    expect(jsonOf(securable.payload)).toEqual(bodyOf('poe1-search.json'));
    expect(securable.headers['x-rate-limit-policy']).toBe('trade-search-request-limit');
    expect(r.sent.map((s) => [s.method, s.path, s.body])).toEqual([
      ['POST', '/api/trade/search/Mercenaries', searchBody('securable')],
    ]);
    expect(r.grants).toEqual(['search']);
  });

  it('a search in Standard answers 400 code 2 this overlay prices Mercenaries only with no grant', async () => {
    const r = await rig({ league: 'Mercenaries' });

    const other = await post(r, '/trade/search/Standard', searchBody('securable'));

    expect([other.statusCode, jsonOf(other.payload)]).toEqual([
      400,
      { error: { code: 2, message: 'this overlay prices Mercenaries only' } },
    ]);
    expect(r.grants).toEqual([]);
  });

  it('an online search body answers 400 code 2 instant buyout only: status must be securable with no grant', async () => {
    const r = await rig({ league: 'Mercenaries' });

    const online = await post(r, '/trade/search/Mercenaries', searchBody('online'));

    expect([online.statusCode, jsonOf(online.payload)]).toEqual([
      400,
      { error: { code: 2, message: NOT_SECURABLE_MESSAGE } },
    ]);
    expect(NOT_SECURABLE_MESSAGE).toBe('instant buyout only: status must be securable');
    expect(r.grants).toEqual([]);
  });

  it("11 fetch ids answer 400 code 2 at most 10 ids per fetch with the fetch family's rate headers and no grant", async () => {
    const r = await rig({ league: 'Mercenaries' });

    const tooMany = await r.app.inject({
      method: 'GET',
      url: `/trade/fetch/${Array.from({ length: 11 }, (_, i) => hexId(i + 1)).join(',')}?query=${FETCH_QUERY}`,
    });

    expect([tooMany.statusCode, jsonOf(tooMany.payload)]).toEqual([
      400,
      { error: { code: 2, message: 'at most 10 ids per fetch' } },
    ]);
    expect(tooMany.headers['x-rate-limit-policy']).toBe('trade-fetch-request-limit');
    expect(r.grants).toEqual([]);
  });

  it("a fetch of the search's ids answers 200 and sends PoE1's fetch path", async () => {
    const r = await rig({ league: 'Mercenaries' });

    const fetched = await r.app.inject({
      method: 'GET',
      url: `/trade/fetch/${FETCH_IDS}?query=${FETCH_QUERY}`,
    });

    expect(fetched.statusCode).toBe(200);
    expect(r.sent.map((s) => s.path)).toEqual([
      `/api/trade/fetch/${FETCH_IDS}?query=${FETCH_QUERY}`,
    ]);
  });

  it('a bank refusal answers 429 with Retry-After and code 3 and sends nothing', async () => {
    const r = await rig({
      league: 'Mercenaries',
      grant: { kind: 'refused', reason: 'gated', retryAfterMs: 3000 },
    });

    const budget = await post(r, '/trade/search/Mercenaries', searchBody('securable'));

    expect(budget.statusCode).toBe(429);
    expect(budget.headers['retry-after']).toBe('3');
    expect(jsonOf(budget.payload)).toEqual({ error: { code: 3, message: 'gated' } });
    expect(r.sent).toEqual([]);
  });
});

describe('AC10: the /trade routes with no poe1 league', () => {
  it('search, exchange and fetch answer 400 code 2 no PoE1 league configured with no grant', async () => {
    const r = await rig({ league: null });

    const search = await post(r, '/trade/search/X', searchBody('securable'));
    const exchange = await post(
      r,
      '/trade/exchange/X',
      '{"query":{"status":{"option":"securable"}}}',
    );
    const fetched = await r.app.inject({ method: 'GET', url: `/trade/fetch/${hexId(1)}?query=q` });

    const noLeague = { error: { code: 2, message: 'no PoE1 league configured' } };
    expect([search, exchange, fetched].map((a) => [a.statusCode, jsonOf(a.payload)])).toEqual([
      [400, noLeague],
      [400, noLeague],
      [400, noLeague],
    ]);
    expect(r.grants).toEqual([]);
  });

  it('GET /trade/data/leagues answers 200 with the fixture list', async () => {
    const r = await rig({ league: null });

    const leagues = await r.app.inject({ method: 'GET', url: '/trade/data/leagues' });

    expect(leagues.statusCode).toBe(200);
    expect(jsonOf(leagues.payload)).toEqual(bodyOf('poe1-leagues.json'));
    expect(leagues.headers['x-rate-limit-policy']).toBe('trade-trade-data-request-limit');
    expect(r.sent.map((s) => s.path)).toEqual(['/api/leagues?type=main&realm=pc']);
  });
});
