// GET /my-market (S12b R21, R22, S28 R12): the user's listed listings of one game with their newest run, through the module's ports only.
// The token guard of createServer runs before it. A failing store read is the one ApiError handler's 500.
import {
  ApiErrorSchema,
  GameSchema,
  LeagueIdSchema,
  MyMarketAnswerSchema,
  type LeagueId,
  type MyMarketAnswer,
} from '@exile-workbench/contracts';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';
import { myMarketRows, type RowsLog } from './my-market-rows.ts';
import type { MarketWatchSettings } from './settings.ts';
import type { MarketWatchPorts } from './store-adapter.ts';
import { poe1StoreUnavailable, UNAVAILABLE_STATUS } from './unavailable.ts';

type RoutePorts = Pick<MarketWatchPorts, 'listings' | 'queueView' | 'checksByIds' | 'soldMap'>;

export type MyMarketRouteDeps = {
  readonly ports: RoutePorts;
  /** S28 R12: PoE1's ports, absent while its store is not open. */
  readonly poe1Ports?: RoutePorts;
  readonly settings: () => Pick<MarketWatchSettings, 'cutPercent' | 'cutHours'>;
  readonly nowMs: () => number;
  readonly log: RowsLog;
};

// TS-MOD-25: the user's listed listings of one league. The cap is far over a shop's size and is the default, so a caller
// that names no limit gets every row it got before.
const MY_MARKET_MAX = 10_000;

/** The query of GET /my-market and GET /hub/data/my-market/items: one league and game, at most limit listings. */
export const MyMarketQuerySchema = z.strictObject({
  league: LeagueIdSchema,
  game: GameSchema.optional(),
  limit: z.coerce.number().int().min(1).max(MY_MARKET_MAX).default(MY_MARKET_MAX),
});

/**
 * The newest `limit` listings of a list the store answers oldest first (`first_seen_ms` ascending), in that order, and
 * `truncated: true` only when older ones were cut (TS-MOD-25).
 */
export const newestOf = <T>(
  all: readonly T[],
  limit: number,
): { readonly kept: readonly T[]; readonly mark: { readonly truncated?: true } } => ({
  kept: all.slice(Math.max(0, all.length - limit)),
  mark: all.length > limit ? { truncated: true } : {},
});

const readFailed = (detail: string): Error =>
  new Error('my-market read failed', { cause: new Error(detail) });

const answerOf = (
  deps: MyMarketRouteDeps,
  ports: RoutePorts,
  { league, limit }: { readonly league: LeagueId; readonly limit: number },
): MyMarketAnswer => {
  const read = ports.listings(league);
  if (!read.ok) {
    throw readFailed(read.error.detail);
  }
  const { kept: listings, mark } = newestOf(read.value, limit);
  const view = ports.queueView(league);
  if (!view.ok) {
    throw readFailed(view.error.detail);
  }
  const ids = listings.flatMap((l) => view.value.newestRun(l.listingId)?.checkId ?? []);
  const rows = ports.checksByIds(ids);
  if (!rows.ok) {
    throw readFailed(rows.error.detail);
  }
  const sold = ports.soldMap(league);
  if (!sold.ok) {
    throw readFailed(sold.error.detail);
  }
  return {
    ok: true,
    league,
    rows: myMarketRows({
      listings,
      view: view.value,
      rows: new Map(rows.value.map((row) => [row.id, row])),
      sold: sold.value,
      settings: deps.settings(),
      nowMs: deps.nowMs(),
      log: deps.log,
    }),
    ...mark,
  };
};

const routes =
  (deps: MyMarketRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    scope.setErrorHandler(apiErrorHandler);
    scope.get(
      '/my-market',
      {
        schema: {
          querystring: MyMarketQuerySchema,
          response: {
            ...GUARD_REPLIES,
            200: MyMarketAnswerSchema,
            400: ApiErrorSchema,
            [UNAVAILABLE_STATUS]: ApiErrorSchema,
            500: ApiErrorSchema,
          },
        },
      },
      async (request, reply) => {
        const { game, ...asked } = request.query;
        const ports = game === 'poe1' ? deps.poe1Ports : deps.ports;
        return ports === undefined
          ? reply.code(UNAVAILABLE_STATUS).send(poe1StoreUnavailable())
          : answerOf(deps, ports, asked);
      },
    );
    done();
  };

export const registerMyMarketRoute = async (
  app: FastifyInstance,
  deps: MyMarketRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
