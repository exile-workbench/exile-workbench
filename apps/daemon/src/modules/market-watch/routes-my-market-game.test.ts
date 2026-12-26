// @layer module. S28 R12, AC11: GET /my-market and its items by game over the registered module and a real store per game.
import {
  ListingIdSchema,
  MyMarketAnswerSchema,
  MyMarketItemsAnswerSchema,
  parseJson,
  type Game,
} from '@exile-workbench/contracts';
import type { TestStore } from '@exile-workbench/store/testing';
import type { FastifyInstance } from 'fastify';
import { fastify } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { BaseContext } from '../../define-module.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { marketRig, ownListing } from './market-rig.testing.ts';

const ROW = {
  poe1: { league: 'Mercenaries', amount: 7, target: 6.3 },
  poe2: { league: 'Mercenaries', amount: 9, target: 8.1 },
} as const;

/** Each game's shop, every call answered by that game's one listing, then more listings of its own ids. */
const shopOf = (game: Game, more = 0) => ({
  account: () => 'Seller1#0001',
  listings: () => ({
    ok: true as const,
    value: [
      ownListing(game, ROW[game].amount),
      ...Array.from({ length: more }, (_, at) => ({
        ...ownListing(game, ROW[game].amount),
        listingId: ListingIdSchema.parse(String(at).repeat(64)),
      })),
    ],
  }),
  lastBaseline: (): never => {
    throw new Error('not used');
  },
});

/** The archived fetch line a game's own listing points at. */
const lineOf = (game: Game): string =>
  JSON.stringify({
    body: JSON.stringify({ result: [{ item: { typeLine: `${game} Ring`, baseType: 'Ring' } }] }),
  });

/** The PoE2 answer word for word as S15b's route writes it. */
const answerText = (game: Game): string =>
  `{"ok":true,"league":"Mercenaries","rows":[{"listingId":"${'a'.repeat(64)}","firstSeenMs":1799996400000,"ask":{"amount":${String(ROW[game].amount)},"currency":"chaos","priceType":"~b/o"},"band":null,"status":null,"checkTs":null,"comparablesN":null,"verdict":{"action":"silent","reason":"not priced yet","target":null},"nextCut":{"listedHours":1,"dueInHours":11,"due":false,"target":${String(ROW[game].target)}},"deferredUntil":null,"priced":"never","sold":null}]}`;

describe('GET /my-market game', () => {
  const opened: TestStore[] = [];
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  const routesOf = async (storeFor?: BaseContext['storeFor'], more = 0) => {
    const routes = useZodProvider(fastify());
    apps.push(routes);
    const shops = { poe1: shopOf('poe1', more), poe2: shopOf('poe2', more) };
    await marketRig(opened, {
      settings: {},
      parts: { routes, ...(storeFor === undefined ? {} : { storeFor }) },
      peers: { shopWatch: shops.poe2, shopWatchFor: (game) => shops[game] },
      lines: { poe1: lineOf('poe1'), poe2: lineOf('poe2') },
    });
    return async (path: string, query: string) => {
      const res = await routes.inject({ method: 'GET', url: `${path}?league=Mercenaries${query}` });
      return { status: res.statusCode, body: res.body };
    };
  };

  it('game poe1 answers the planted PoE1 rows only on both routes, no game answers byte-equal to the recorded PoE2 answers, game poe3 400, and storeFor poe1 Err 503 PoE1 store unavailable', async () => {
    const get = await routesOf();
    const poe1 = await get('/my-market', '&game=poe1');
    const parsed = parseJson(poe1.body, MyMarketAnswerSchema, 'MyMarketAnswer');
    expect(parsed.ok).toBe(true);
    expect(poe1).toEqual({ status: 200, body: answerText('poe1') });
    expect(await get('/my-market', '')).toEqual({ status: 200, body: answerText('poe2') });
    expect(await get('/my-market', '&game=poe2')).toEqual({
      status: 200,
      body: answerText('poe2'),
    });
    expect((await get('/my-market', '&game=poe3')).status).toBe(400);

    const items = '/hub/data/my-market/items';
    const [one, none, two] = [
      await get(items, '&game=poe1'),
      await get(items, ''),
      await get(items, '&game=poe2'),
    ];
    expect([one.status, one.body.includes('poe1 Ring'), one.body.includes('poe2')]).toEqual([
      200,
      true,
      false,
    ]);
    expect([none.status, none.body.includes('poe2 Ring'), none.body.includes('poe1')]).toEqual([
      200,
      true,
      false,
    ]);
    expect(two).toEqual(none);
    expect((await get(items, '&game=poe3')).status).toBe(400);

    const down = await routesOf((game) => ({
      ok: false,
      error: { code: 'store.unavailable', game },
    }));
    const unavailable = {
      status: 503,
      body: '{"code":"internal_error","message":"PoE1 store unavailable"}',
    };
    expect(await down('/my-market', '&game=poe1')).toEqual(unavailable);
    expect(await down(items, '&game=poe1')).toEqual(unavailable);
    expect((await down('/my-market', '')).body).toBe(answerText('poe2'));
  });

  it('TS-MOD-25: both routes take a limit that keeps the newest listings in the store order (oldest first) and marks the cut: two listings answer both with no truncated, limit=1 the newer one with truncated true, 10000 is the cap and 10001 answers 400', async () => {
    const get = await routesOf(undefined, 1);
    const rows = async (query: string) => {
      const parsed = parseJson((await get('/my-market', query)).body, MyMarketAnswerSchema, 'rows');
      return parsed.ok
        ? [parsed.value.rows.map((row) => row.listingId), parsed.value.truncated]
        : parsed.error;
    };
    const items = async (query: string) => {
      const res = await get('/hub/data/my-market/items', query);
      const parsed = parseJson(res.body, MyMarketItemsAnswerSchema, 'items');
      return parsed.ok
        ? [parsed.value.items.map((item) => item.listingId), parsed.value.truncated]
        : parsed.error;
    };
    // The rig's shop answers its listings oldest first, as the store does (first_seen_ms ascending).
    const whole = [['a'.repeat(64), '0'.repeat(64)], undefined];
    const newest = [['0'.repeat(64)], true];

    expect([await rows(''), await items('')]).toEqual([whole, whole]);
    expect([await rows('&limit=1'), await items('&limit=1')]).toEqual([newest, newest]);
    expect([await rows('&limit=10000'), await items('&limit=10000')]).toEqual([whole, whole]);
    expect([
      (await get('/my-market', '&limit=10001')).status,
      (await get('/hub/data/my-market/items', '&limit=10001')).status,
    ]).toEqual([400, 400]);
  });
});
