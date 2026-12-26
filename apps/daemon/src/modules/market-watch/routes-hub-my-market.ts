// GET /hub/data/my-market/items (S15b R5-R7, D-S15b-2, S28 R12): one game's listed listings, each its item summary from the
// archive line its newest ask points at, each distinct line read once. Behind the daemon's token guard; a listings read failure answers 503.
import {
  ApiErrorSchema,
  itemSummaryOf,
  MyMarketItemsAnswerSchema,
  parseJsonText,
  type ApiError,
  type ItemSummary,
  type MyMarketItemsAnswer,
} from '@exile-workbench/contracts';
import type { OwnListing } from '@exile-workbench/store';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { FastifyInstance, FastifyPluginCallback } from 'fastify';
import { GUARD_REPLIES } from '../../http/guards.ts';
import { apiErrorHandler } from '../../http/api-error.ts';
import { listingOfRecord } from './cold-start.ts';
import { MyMarketQuerySchema, newestOf } from './routes-my-market.ts';
import type { MarketWatchPorts } from './store-adapter.ts';
import { poe1StoreUnavailable, UNAVAILABLE_STATUS } from './unavailable.ts';

type ItemPorts = Pick<MarketWatchPorts, 'listings' | 'archiveRead'>;

export type MyMarketItemsRouteDeps = ItemPorts & {
  /** S28 R12: PoE1's ports, absent while its store is not open. */
  readonly poe1?: ItemPorts;
  readonly log: (line: string) => void;
};

const unavailable = (): ApiError =>
  ApiErrorSchema.parse({ code: 'internal_error', message: 'the shop listings are unavailable' });

/** One listing's item: null with no ask; 'unreadable' when its line or its result entry cannot be read (R7). */
type Entry = ItemSummary | null | 'unreadable';

const entryOf = async (
  listing: OwnListing,
  lineOf: (listing: OwnListing) => Promise<string | null>,
): Promise<Entry> => {
  if (listing.ask === null) {
    return null;
  }
  const line = await lineOf(listing);
  const read = line === null ? null : listingOfRecord(line, listing.ask.resultIndex);
  const item = read?.ok === true ? parseJsonText(read.value.itemText) : null;
  return item?.ok === true ? itemSummaryOf(item.value, listing.listingId) : 'unreadable';
};

const answerOf = async (
  deps: Pick<MyMarketItemsRouteDeps, 'archiveRead' | 'log'>,
  league: MyMarketItemsAnswer['league'],
  asked: { readonly all: readonly OwnListing[]; readonly limit: number },
): Promise<MyMarketItemsAnswer> => {
  const { kept: listings, mark } = newestOf(asked.all, asked.limit);
  // Grouped by `<file>:<offset>`: a fetch line holds up to 10 listings, read once per request (R6).
  const lines = new Map<string, Promise<string | null>>();
  const lineOf = async (listing: OwnListing): Promise<string | null> => {
    const ref = listing.ask?.archive;
    if (ref === undefined) {
      return null;
    }
    const key = `${ref.file}:${String(ref.offset)}`;
    const known = lines.get(key);
    if (known !== undefined) {
      return known;
    }
    const read = deps.archiveRead(ref).then((r) => (r.ok ? r.value : null));
    lines.set(key, read);
    return read;
  };
  const entries = await Promise.all(listings.map(async (l) => entryOf(l, lineOf)));
  const unreadable = entries.filter((e) => e === 'unreadable').length;
  if (unreadable > 0) {
    deps.log(
      `my-market items league=${league} listings=${String(listings.length)} unreadable=${String(unreadable)}`,
    );
  }
  return {
    ok: true,
    league,
    items: listings.map((l, i) => {
      const entry = entries[i] ?? null;
      return { listingId: l.listingId, item: entry === 'unreadable' ? null : entry };
    }),
    ...mark,
  };
};

const routes =
  (deps: MyMarketItemsRouteDeps): FastifyPluginCallback =>
  (instance, _options, done) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    scope.setErrorHandler(apiErrorHandler);
    scope.get(
      '/hub/data/my-market/items',
      {
        schema: {
          querystring: MyMarketQuerySchema,
          response: {
            ...GUARD_REPLIES,
            200: MyMarketItemsAnswerSchema,
            400: ApiErrorSchema,
            [UNAVAILABLE_STATUS]: ApiErrorSchema,
            500: ApiErrorSchema,
          },
        },
      },
      async (request, reply) => {
        const { league, game, limit } = request.query;
        const ports = game === 'poe1' ? deps.poe1 : deps;
        if (ports === undefined) {
          return reply.code(UNAVAILABLE_STATUS).send(poe1StoreUnavailable());
        }
        const listings = ports.listings(league);
        return listings.ok
          ? answerOf({ archiveRead: ports.archiveRead, log: deps.log }, league, {
              all: listings.value,
              limit,
            })
          : reply.code(UNAVAILABLE_STATUS).send(unavailable());
      },
    );
    done();
  };

/** Registers GET /hub/data/my-market/items in its own scope, under S14's screen data prefix. The token guard of createServer runs before it. */
export const registerMyMarketItemsRoute = async (
  app: FastifyInstance,
  deps: MyMarketItemsRouteDeps,
): Promise<void> => {
  await app.register(routes(deps));
};
