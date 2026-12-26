// @layer module. GET /sales by game over the registered module and a real store per game.
import { ListingIdSchema, type Game } from '@exile-workbench/contracts';
import type { LedgerRow } from '@exile-workbench/store';
import type { TestStore } from '@exile-workbench/store/testing';
import type { FastifyInstance } from 'fastify';
import { fastify } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { BaseContext } from '../../define-module.ts';
import { useZodProvider } from '../../http/zod-provider.ts';
import { LEAGUES, salesRig, type SalesRig } from './sales-rig.testing.ts';

const idOf = (game: Game): string => (game === 'poe1' ? '1' : '2').repeat(64);

const ledgerRow = (game: Game): LedgerRow => ({
  listingId: ListingIdSchema.parse(idOf(game)),
  soldAt: 1000,
  priceAmount: 2,
  priceCurrency: 'divine',
  chaosValue: 240,
  rateDivine: 120,
  rateExalted: null,
  item: `{"id":"${game}"}`,
  archive: { file: 'f.jsonl', offset: 0, length: 1 },
  resultIndex: 0,
});

/** One row per game, in that game's store, under the PoE1 league name in both: only the store tells them apart. */
const plant = async (r: SalesRig): Promise<void> => {
  for (const game of ['poe1', 'poe2'] as const) {
    const { store, mono } = r.stores[game];
    const written = store.salesWatch.record({
      league: LEAGUES.poe1,
      firstSeen: 1,
      rows: [ledgerRow(game)],
      ownIds: new Set(),
      stampedAt: 1,
    });
    await mono.advanceAsync(0);
    expect((await written).ok).toBe(true);
  }
};

/** The PoE2 answer word for word as the My market screen's route writes it. */
const answerText = (game: Game): string =>
  `{"ok":true,"league":"Mercenaries","rows":[{"listingId":"${idOf(game)}","soldAt":1000,"price":{"amount":2,"currency":"divine"},"chaosValue":240,"rates":{"divine":120,"exalted":null},"item":{"id":"${game}"},"stamped":false,"ask":null}],"next":null}`;

describe('GET /sales game', () => {
  const opened: TestStore[] = [];
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
    await Promise.all(opened.splice(0).map(async (t) => t.store.close()));
  });

  const routesOf = async (parts: Partial<BaseContext>) => {
    const routes = useZodProvider(fastify());
    apps.push(routes);
    const r = await salesRig(opened, { settings: {}, parts: { ...parts, routes } });
    await plant(r);
    const get = async (query: string) => {
      const res = await routes.inject({ method: 'GET', url: `/sales?league=Mercenaries${query}` });
      return { status: res.statusCode, body: res.body };
    };
    return get;
  };

  it('game poe1 answers the planted PoE1 rows only, no game answers byte-equal to the recorded PoE2 answer, game poe3 400, and storeFor poe1 Err 503 PoE1 store unavailable', async () => {
    const get = await routesOf({});
    expect(await get('&game=poe1')).toEqual({ status: 200, body: answerText('poe1') });
    expect(await get('')).toEqual({ status: 200, body: answerText('poe2') });
    expect(await get('&game=poe2')).toEqual({ status: 200, body: answerText('poe2') });
    expect((await get('&game=poe3')).status).toBe(400);

    const down = await routesOf({
      storeFor: (game) => ({ ok: false, error: { code: 'store.unavailable', game } }),
    });
    expect(await down('&game=poe1')).toEqual({
      status: 503,
      body: '{"code":"internal_error","message":"PoE1 store unavailable"}',
    });
    expect(await down('')).toEqual({ status: 200, body: answerText('poe2') });
  });
});
