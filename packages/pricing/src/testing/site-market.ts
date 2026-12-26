// Test support (S4 R48): a market answered as the trade site answers it, its page in the site's own currency order and,
// for a body that names one currency, only the listings priced in it, cheapest first.
import {
  CurrencyIdSchema,
  parseJson,
  QueryIdSchema,
  Trade2SearchBodySchema,
  type ListingId,
  type Trade2Listing,
  type Trade2SearchBody,
} from '@exile-workbench/contracts';
import { z } from 'zod';
import type { Answer, Command, PricingDeps } from '../types.ts';
import { listingOf } from './market.ts';

// trade2 answers at most 100 ids per search (contracts `trade2/search.ts`).
const MAX_SEARCH_IDS = 100;

const PricedBodySchema = z.looseObject({
  query: z.looseObject({
    filters: z
      .looseObject({
        trade_filters: z
          .looseObject({
            filters: z.looseObject({ price: z.looseObject({ option: z.string() }).optional() }),
          })
          .optional(),
      })
      .optional(),
  }),
});

/** The currency a body asks its listings to be priced in, null for every currency. */
export const currencyAsked = (body: unknown): string | null =>
  PricedBodySchema.parse(body).query.filters?.trade_filters?.filters.price?.option ?? null;

/** `count` listings of one ask, ids `<prefix>0`, `<prefix>1`, ... */
export const asksOf = (
  prefix: string,
  count: number,
  ask: { readonly amount: number; readonly currency: string; readonly account?: string },
): readonly Trade2Listing[] =>
  Array.from({ length: count }, (_, at) => listingOf({ id: `${prefix}${String(at)}`, ...ask }));

const amountOf = (listing: Trade2Listing): number => listing.listing.price?.amount ?? 0;

/** Answers each command from `matching(body)`, the body's matches in the site's order. */
export const siteMarket = (
  matching: (body: Trade2SearchBody) => readonly Trade2Listing[],
): ((command: Command) => Answer) => {
  const pool = new Map<ListingId, Trade2Listing>();
  let searches = 0;
  return (command) => {
    if (command.kind === 'fetch') {
      const listings = command.ids.flatMap((id) => pool.get(id) ?? []);
      return {
        ok: true,
        value: {
          listings,
          missing: command.ids.filter((id) => !pool.has(id)),
          unasked: [],
          complete: true,
          error: null,
          warnings: [],
          archived: [],
        },
      };
    }
    searches += 1;
    const asked = currencyAsked(command.body);
    const currency = asked === null ? null : CurrencyIdSchema.parse(asked);
    const every = matching(command.body);
    const found =
      currency === null
        ? every
        : every
            .filter((listing) => listing.listing.price?.currency === currency)
            .toSorted((a, b) => amountOf(a) - amountOf(b));
    for (const listing of found) {
      pool.set(listing.id, listing);
    }
    return {
      ok: true,
      value: {
        answer: {
          // trade2 names no query id for an empty answer (S1 R6).
          ...(found.length === 0 ? {} : { id: QueryIdSchema.parse(`q${String(searches)}`) }),
          result: found.slice(0, MAX_SEARCH_IDS).map((listing) => listing.id),
          total: found.length,
        },
        body: command.text,
        archived: null,
        recordId: null,
      },
    };
  };
};

/** `respond` as the driver's trade calls, every command kept in `commands`. */
export const tradeOf = (
  respond: (command: Command) => Answer,
): Pick<PricingDeps, 'search' | 'fetch'> & { readonly commands: readonly Command[] } => {
  const commands: Command[] = [];
  const answered = (command: Command): Answer => {
    commands.push(command);
    return respond(command);
  };
  return {
    commands,
    search: async (text) => {
      const body = parseJson(text, Trade2SearchBodySchema, 'Trade2SearchBody');
      if (!body.ok) {
        throw new Error('a search body does not parse');
      }
      const answer = answered({ kind: 'search', body: body.value, text });
      if (!answer.ok) {
        return Promise.resolve(answer);
      }
      if (!('answer' in answer.value)) {
        throw new Error('a search was answered with a fetch outcome');
      }
      return Promise.resolve({ ok: true, value: answer.value });
    },
    fetch: async (queryId, ids) => {
      const answer = answered({ kind: 'fetch', queryId, ids });
      if (!answer.ok) {
        return Promise.resolve(answer);
      }
      if (!('complete' in answer.value)) {
        throw new Error('a fetch was answered with a search result');
      }
      return Promise.resolve({ ok: true, value: answer.value });
    },
  };
};
