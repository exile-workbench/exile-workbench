// listing_snapshots read (S5 data listing_snapshots): the rows of a run's query ids, by (league, query_id).
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type Selectable,
} from 'kysely';
import { z } from 'zod';
import type { LeagueId, QueryId, Result } from '@exile-workbench/contracts';
import type { StoreReadError } from '../errors.ts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';

export type TradeDb = Pick<DB, ModuleTables['trade']>;

type ListingSnapshotRow = Selectable<TradeDb['listing_snapshots']>;

const ListingSnapshotRowSchema: z.ZodType<ListingSnapshotRow> = z.object({
  id: z.number().nullable(),
  ts: z.number(),
  league: z.string(),
  listing_id: z.string(),
  query_id: z.string().nullable(),
  origin: z.string(),
  price_amount: z.number().nullable(),
  price_currency: z.string().nullable(),
  price_type: z.string().nullable(),
  indexed_at: z.number().nullable(),
  account_name: z.string().nullable(),
  seller_online: z.number().nullable(),
  base_type: z.string().nullable(),
  name: z.string().nullable(),
  type_line: z.string().nullable(),
  rarity: z.string().nullable(),
  frame_type: z.number().nullable(),
  ilvl: z.number().nullable(),
  identified: z.number().nullable(),
  flags: z.string(),
  mod_lines: z.string(),
  archive_file: z.string(),
  archive_offset: z.number(),
  archive_length: z.number(),
  result_index: z.number(),
});

export type TradeStore = {
  /** The rows of `queryIds` in `league`, ordered by `ts`, `result_index`. */
  readonly listingsOf: (
    league: LeagueId,
    queryIds: readonly QueryId[],
  ) => Result<readonly ListingSnapshotRow[], StoreReadError>;
};

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (R6).
const tradeDb = (): Kysely<TradeDb> =>
  new Kysely<TradeDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

const readError = (detail: string): Result<never, StoreReadError> => ({
  ok: false,
  error: { code: 'store.read', detail },
});

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const createTradeStore = (deps: { readonly readDb: Database.Database }): TradeStore => ({
  listingsOf: (league, queryIds) => {
    if (queryIds.length === 0) {
      return { ok: true, value: [] };
    }
    const compiled = tradeDb()
      .selectFrom('listing_snapshots')
      .selectAll()
      .where('league', '=', league)
      .where('query_id', 'in', [...queryIds])
      .orderBy('ts')
      .orderBy('result_index')
      .orderBy('id')
      .compile();
    let found: unknown;
    try {
      found = deps.readDb.prepare(compiled.sql).all(...compiled.parameters);
    } catch (error) {
      return readError(messageOf(error));
    }
    const parsed = z.array(ListingSnapshotRowSchema).safeParse(found);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : readError(`listing_snapshots row unreadable: ${parsed.error.message}`);
  },
});
