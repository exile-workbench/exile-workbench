// GET /sales (S12c R18, S28 R12): one game's ledger page newest (sold_at, listing_id) first, each row with its stamp and the newest own
// ask shop-watch holds for it. Behind the daemon's token guard; a store or peer read failure answers 503.
import {
  ApiErrorSchema,
  parseJsonText,
  SalesAnswerSchema,
  type ApiError,
  type Game,
  type LeagueId,
  type ListingId,
  type SalesAnswer,
} from '@exile-workbench/contracts';
import type { OwnAsk, SaleRow, SalesWatchStore, ShopWatchPeer } from '@exile-workbench/store';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';
import { cursorOf, cursorText, SalesQuerySchema } from './sales-answer.ts';

const UNAVAILABLE_STATUS = 503;

type SalesSide = {
  readonly store: Pick<SalesWatchStore, 'salesPage'>;
  readonly shopWatch: () => ShopWatchPeer | undefined;
};

export type SalesRouteDeps = SalesSide & {
  /** S28 R12: PoE1's store and shop, absent while its store is not open. */
  readonly poe1?: SalesSide;
};

/** The 503 body: the daemon's ApiError, its fixed sentence naming the ledger (no 5xx code but internal_error exists). */
const unavailable = (message: string): ApiError =>
  ApiErrorSchema.parse({ code: 'internal_error', message });

const badCursor = (): Error & { readonly statusCode: 400 } =>
  Object.assign(new Error('bad sales cursor'), { statusCode: 400 as const });

const itemOf = (text: string): Readonly<Record<string, unknown>> => {
  const json = parseJsonText(text);
  return z.looseObject({}).parse(json.ok ? json.value : {});
};

const rowOf = (row: SaleRow, stamped: ReadonlySet<string>, ask: OwnAsk | null) => ({
  listingId: row.listingId,
  soldAt: row.soldAt,
  price: { amount: row.priceAmount, currency: row.priceCurrency },
  chaosValue: row.chaosValue,
  rates: { divine: row.rateDivine, exalted: row.rateExalted },
  item: itemOf(row.item),
  stamped: stamped.has(cursorText(row.soldAt, row.listingId)),
  ask:
    ask === null
      ? null
      : {
          amount: ask.amount,
          currency: ask.currency,
          priceType: ask.priceType,
          indexedAtMs: ask.indexedAtMs,
        },
});

type Page =
  | { readonly kind: 'page'; readonly answer: SalesAnswer }
  | { readonly kind: 'down'; readonly message: string };

const LEDGER_DOWN = { kind: 'down', message: 'the sales ledger is unavailable' } as const;
const POE1_DOWN = { kind: 'down', message: 'PoE1 store unavailable' } as const;

const pageOf = (
  deps: SalesSide,
  query: {
    readonly league: LeagueId;
    readonly before?: string | undefined;
    readonly limit: number;
  },
): Page => {
  const before = query.before === undefined ? null : cursorOf(query.before);
  if (query.before !== undefined && before === null) {
    throw badCursor();
  }
  const page = deps.store.salesPage(query.league, before, query.limit);
  const shop = deps.shopWatch();
  const listings = shop?.listings(query.league, { gone: true }) ?? { ok: true, value: [] };
  if (!page.ok || !listings.ok) {
    return LEDGER_DOWN;
  }
  const asks = new Map<ListingId, OwnAsk | null>(listings.value.map((l) => [l.listingId, l.ask]));
  const rows = page.value.rows.map((row) =>
    rowOf(row, page.value.stamped, asks.get(row.listingId) ?? null),
  );
  const last = page.value.rows.at(-1);
  return {
    kind: 'page',
    answer: {
      ok: true,
      league: query.league,
      rows,
      next:
        last === undefined || rows.length < query.limit
          ? null
          : cursorText(last.soldAt, last.listingId),
    },
  };
};

/** S28 R12: the query's game picks the side, PoE2's unless it names poe1. */
const sideOf = (deps: SalesRouteDeps, game: Game | undefined): SalesSide | undefined =>
  game === 'poe1' ? deps.poe1 : deps;

const routes =
  (deps: SalesRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    scope.setErrorHandler(apiErrorHandler);
    scope.get(
      '/sales',
      {
        schema: {
          querystring: SalesQuerySchema,
          response: {
            ...GUARD_REPLIES,
            200: SalesAnswerSchema,
            400: ApiErrorSchema,
            [UNAVAILABLE_STATUS]: ApiErrorSchema,
            500: ApiErrorSchema,
          },
        },
      },
      async (request, reply) => {
        const side = sideOf(deps, request.query.game);
        const page = side === undefined ? POE1_DOWN : pageOf(side, request.query);
        return page.kind === 'page'
          ? page.answer
          : reply.code(UNAVAILABLE_STATUS).send(unavailable(page.message));
      },
    );
    done();
  };

/** Registers GET /sales in its own scope. The token guard of createServer runs before it. */
export const registerSalesRoute = async (
  app: FastifyInstance,
  deps: SalesRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
