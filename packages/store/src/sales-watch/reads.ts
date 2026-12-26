// The sales-watch reads (S12c R15, R18): the newest stamp per listing with its ledger row, and the Sales page by the
// `(sold_at, listing_id)` cursor, each one statement compiled by the folder's compile-only Kysely.
import type Database from 'better-sqlite3';
import { sql, type CompiledQuery } from 'kysely';
import { z } from 'zod';
import {
  LeagueIdSchema,
  ListingIdSchema,
  type LeagueId,
  type ListingId,
} from '@exile-workbench/contracts';
import { allOf, salesDb } from './statements.ts';
import type { SaleRow, SalesCursor, SoldStamp } from './types.ts';

/** The page's stamped set holds `<soldAt>:<listingId>` keys, the cursor's text form. */
export const saleKey = (soldAt: number, listingId: string): string =>
  `${String(soldAt)}:${listingId}`;

const StampRowSchema = z.object({
  listing_id: ListingIdSchema,
  sold_at: z.number(),
  stamped_at: z.number(),
  price_amount: z.number(),
  price_currency: z.string(),
  chaos_value: z.number().nullable(),
  item: z.string(),
});

const SaleRowSchema = z.object({
  league: LeagueIdSchema,
  listing_id: ListingIdSchema,
  sold_at: z.number(),
  price_amount: z.number(),
  price_currency: z.string(),
  chaos_value: z.number().nullable(),
  rate_divine: z.number().nullable(),
  rate_exalted: z.number().nullable(),
  item: z.string(),
  first_seen: z.number(),
  archive_file: z.string(),
  archive_offset: z.number(),
  archive_length: z.number(),
  result_index: z.number(),
});

const KeyRowSchema = z.object({ listing_id: z.string(), sold_at: z.number() });

/** R15: per listing the newest sold_stamps row by sold_at, joined to its merchant_sales row on the full key. */
export const newestStampsQuery = (league: string, idsJson: string | null): CompiledQuery =>
  salesDb()
    .selectFrom((eb) => {
      const joined = eb
        .selectFrom('sold_stamps as s')
        .innerJoin('merchant_sales as m', (join) =>
          join
            .onRef('m.league', '=', 's.league')
            .onRef('m.listing_id', '=', 's.listing_id')
            .onRef('m.sold_at', '=', 's.sold_at'),
        )
        .select([
          's.listing_id',
          's.sold_at',
          's.stamped_at',
          'm.price_amount',
          'm.price_currency',
          'm.chaos_value',
          'm.item',
        ])
        .select(
          sql<number>`ROW_NUMBER() OVER (PARTITION BY s.listing_id ORDER BY s.sold_at DESC)`.as(
            'rn',
          ),
        )
        .where('s.league', '=', league);
      return (
        idsJson === null
          ? joined
          : joined.where(sql<boolean>`s.listing_id IN (SELECT value FROM json_each(${idsJson}))`)
      ).as('ranked');
    })
    .select([
      'listing_id',
      'sold_at',
      'stamped_at',
      'price_amount',
      'price_currency',
      'chaos_value',
      'item',
    ])
    .where('rn', '=', sql.lit(1))
    .orderBy('listing_id')
    .compile();

export const newestStamps = (
  db: Database.Database,
  league: LeagueId,
  ids: readonly ListingId[] | null,
): SoldStamp[] =>
  z
    .array(StampRowSchema)
    .parse(allOf(db, newestStampsQuery(league, ids === null ? null : JSON.stringify(ids))))
    .map((row) => ({
      listingId: row.listing_id,
      soldAt: row.sold_at,
      stampedAt: row.stamped_at,
      sale: {
        amount: row.price_amount,
        currency: row.price_currency,
        chaosValue: row.chaos_value,
        item: row.item,
      },
    }));

/** R18: rows strictly before the cursor, newest `(sold_at, listing_id)` first. */
export const salesPageQuery = (
  league: string,
  before: SalesCursor | null,
  limit: number,
): CompiledQuery => {
  const all = salesDb().selectFrom('merchant_sales').selectAll().where('league', '=', league);
  return (
    before === null
      ? all
      : all.where(sql<boolean>`(sold_at, listing_id) < (${before.soldAt}, ${before.listingId})`)
  )
    .orderBy('sold_at', 'desc')
    .orderBy('listing_id', 'desc')
    .limit(limit)
    .compile();
};

/** The page's keys that carry a sold stamp. */
const stampedKeysQuery = (league: string, keysJson: string): CompiledQuery =>
  salesDb()
    .selectFrom('sold_stamps')
    .select(['listing_id', 'sold_at'])
    .where('league', '=', league)
    .where(
      sql<boolean>`(listing_id, sold_at) IN (SELECT value ->> '$.listingId', value ->> '$.soldAt' FROM json_each(${keysJson}))`,
    )
    .compile();

export const salesPage = (
  db: Database.Database,
  page: {
    readonly league: LeagueId;
    readonly before: SalesCursor | null;
    readonly limit: number;
  },
): { readonly rows: SaleRow[]; readonly stamped: ReadonlySet<string> } => {
  const { league, before, limit } = page;
  const rows = z
    .array(SaleRowSchema)
    .parse(allOf(db, salesPageQuery(league, before, limit)))
    .map((row): SaleRow => ({
      league: row.league,
      listingId: row.listing_id,
      soldAt: row.sold_at,
      priceAmount: row.price_amount,
      priceCurrency: row.price_currency,
      chaosValue: row.chaos_value,
      rateDivine: row.rate_divine,
      rateExalted: row.rate_exalted,
      item: row.item,
      firstSeen: row.first_seen,
      archive: { file: row.archive_file, offset: row.archive_offset, length: row.archive_length },
      resultIndex: row.result_index,
    }));
  const keysJson = JSON.stringify(
    rows.map((row) => ({ listingId: row.listingId, soldAt: row.soldAt })),
  );
  const stamped =
    rows.length === 0
      ? new Set<string>()
      : new Set(
          z
            .array(KeyRowSchema)
            .parse(allOf(db, stampedKeysQuery(league, keysJson)))
            .map((key) => saleKey(key.sold_at, key.listing_id)),
        );
  return { rows, stamped };
};
