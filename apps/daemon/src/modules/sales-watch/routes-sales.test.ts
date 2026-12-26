// @layer module. S12c R18 / AC21: GET /sales through createServer's guards and inject, over the real test store.
import {
  ApiErrorSchema,
  LeagueIdSchema,
  ListingIdSchema,
  parseJson,
  SalesAnswerSchema,
  type ListingId,
} from '@exile-workbench/contracts';
import type { LedgerRow, OwnListing, SalesWatchStore, ShopWatchPeer } from '@exile-workbench/store';
import { createTestStore, type TestStore } from '@exile-workbench/store/testing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { createServer } from '../../http/server.ts';
import { migrationFolders } from '../../migration-folders.ts';
import { registerSalesRoute } from './routes-sales.ts';

const PORT = 17862;
const TOKEN = 'c3'.repeat(32);
const T0 = 1_793_016_000_000;
const AUTH = { host: `127.0.0.1:${String(PORT)}`, 'x-apt-token': TOKEN } as const;
const LEAGUE = LeagueIdSchema.parse('Fate of the Vaal');
const id = (n: number): ListingId => ListingIdSchema.parse(n.toString(16).padStart(64, '0'));

const row = (n: number): LedgerRow => ({
  listingId: id(n),
  soldAt: 1_000 * n,
  priceAmount: n,
  priceCurrency: 'divine',
  chaosValue: 120 * n,
  rateDivine: 120,
  rateExalted: 0.5,
  item: `{"id":"x${String(n)}","extra":{"a":1}}`,
  archive: { file: 'trade2-history/a.jsonl', offset: n, length: 1 },
  resultIndex: n - 1,
});

const known = {
  league: LEAGUE,
  listingId: id(3),
  account: 'Seller1#0001',
  firstSeenMs: 1,
  lastSeenMs: 1,
  goneAtMs: 2,
  goneKind: 'vanished',
  ask: {
    atMs: 1,
    amount: 4,
    currency: 'divine',
    priceType: '~price',
    indexedAtMs: 500,
    archive: { file: 'f', offset: 0, length: 1 },
    resultIndex: 0,
  },
} as const satisfies OwnListing;

const shop = {
  account: () => 'Seller1#0001',
  listings: () => ({ ok: true, value: [known] }),
  lastBaseline: () => null,
} as const satisfies ShopWatchPeer;

const bodyOf = <T>(res: LightMyRequestResponse, schema: z.ZodType<T>): T => {
  const parsed = parseJson(res.body, schema, 'reply');
  if (!parsed.ok) {
    throw new Error(`reply ${String(res.statusCode)} does not parse: ${res.body}`);
  }
  return parsed.value;
};

describe('sales route', () => {
  const stores: TestStore[] = [];
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
    await Promise.all(stores.splice(0).map(async (t) => t.store.close()));
  });

  const rig = async (o: { readonly store?: Pick<SalesWatchStore, 'salesPage'> } = {}) => {
    const test = createTestStore({ folders: migrationFolders(), now: T0 });
    stores.push(test);
    const written = test.store.salesWatch.record({
      league: LEAGUE,
      firstSeen: T0,
      rows: [row(1), row(2), row(3)],
      ownIds: new Set([id(3)]),
      stampedAt: T0,
    });
    await test.mono.advanceAsync(0);
    expect((await written).ok).toBe(true);
    const app = createServer({ port: PORT, token: TOKEN, logger: pino({ level: 'silent' }) });
    apps.push(app);
    await registerSalesRoute(app, {
      store: o.store ?? test.store.salesWatch,
      shopWatch: () => shop,
    });
    await app.ready();
    const get = async (query: string, headers: Readonly<Record<string, string>> = AUTH) =>
      app.inject({ method: 'GET', url: `/sales?${query}`, headers });
    return { get };
  };

  it('no token answers 401, limit 501 answers 400, a bad league or cursor 400, a store that fails the read 503 with the daemon ApiError, and over 3 seeded rows limit 2 answers the two newest and a next that yields the third, whose page answers next null', async () => {
    const r = await rig();
    const league = `league=${encodeURIComponent(LEAGUE)}`;
    expect((await r.get(league, { host: AUTH.host })).statusCode).toBe(401);
    expect((await r.get(`${league}&limit=501`)).statusCode).toBe(400);
    expect((await r.get('league=')).statusCode).toBe(400);
    const badCursor = await r.get(`${league}&before=x`);
    expect(badCursor.statusCode).toBe(400);
    expect(bodyOf(badCursor, ApiErrorSchema).code).toBe('bad_request');

    const first = await r.get(`${league}&limit=2`);
    expect(first.statusCode).toBe(200);
    const page = bodyOf(first, SalesAnswerSchema);
    expect(page.rows.map((x) => x.listingId)).toEqual([id(3), id(2)]);
    expect(page.next).toBe(`2000:${id(2)}`);
    const second = bodyOf(
      await r.get(`${league}&limit=2&before=${encodeURIComponent(page.next ?? '')}`),
      SalesAnswerSchema,
    );
    expect(second.rows.map((x) => x.listingId)).toEqual([id(1)]);
    expect(second.next).toBeNull();

    const down = await rig({
      store: {
        salesPage: () => ({ ok: false, error: { code: 'store.read', detail: 'closed' } }),
      },
    });
    const failed = await down.get(league);
    expect(failed.statusCode).toBe(503);
    expect(bodyOf(failed, ApiErrorSchema)).toEqual({
      code: 'internal_error',
      message: 'the sales ledger is unavailable',
    });
  });

  it('a row of a known listing carries stamped true and its newest ask, a row of an unknown listing ask null, price before ask, and the answer parses with SalesAnswerSchema', async () => {
    const r = await rig();
    const res = await r.get(`league=${encodeURIComponent(LEAGUE)}`);
    const answer = bodyOf(res, SalesAnswerSchema);
    const [newest, middle] = answer.rows;
    expect(newest).toEqual({
      listingId: id(3),
      soldAt: 3000,
      price: { amount: 3, currency: 'divine' },
      chaosValue: 360,
      rates: { divine: 120, exalted: 0.5 },
      item: { id: 'x3', extra: { a: 1 } },
      stamped: true,
      ask: { amount: 4, currency: 'divine', priceType: '~price', indexedAtMs: 500 },
    });
    expect(Object.keys(newest ?? {}).indexOf('price')).toBeLessThan(
      Object.keys(newest ?? {}).indexOf('ask'),
    );
    expect([middle?.stamped, middle?.ask]).toEqual([false, null]);
  });
});
