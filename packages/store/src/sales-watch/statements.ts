// The sales-watch statements (S12c, ADR-0007): each built by a compile-only Kysely over the module's two tables and run
// on better-sqlite3 as compiled. Every value is bound, a row list is one `json_each` over a bound JSON array.
// Both tables are append-only (X49, CR1): inserts and reads only.
import type Database from 'better-sqlite3';
import {
  DummyDriver,
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  sql,
  type CompiledQuery,
} from 'kysely';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';

type SalesDb = Pick<DB, ModuleTables['sales-watch']>;

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (pricing/queries.ts).
export const salesDb = (): Kysely<SalesDb> =>
  new Kysely<SalesDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

const LEDGER_COLUMNS = [
  'league',
  'listing_id',
  'sold_at',
  'price_amount',
  'price_currency',
  'chaos_value',
  'rate_divine',
  'rate_exalted',
  'item',
  'first_seen',
  'archive_file',
  'archive_offset',
  'archive_length',
  'result_index',
] as const;

/**
 * R10, E-S12c-2: every row by `INSERT ... ON CONFLICT DO NOTHING`, answering the keys this insert added (D-S12cP-4).
 * `WHERE true` lets SQLite read the upsert clause after `INSERT ... SELECT ... FROM`.
 */
export const insertLedgerQuery = (o: {
  readonly league: string;
  readonly firstSeen: number;
  readonly rowsJson: string;
}): CompiledQuery =>
  salesDb()
    .insertInto('merchant_sales')
    .columns(LEDGER_COLUMNS)
    .expression(
      sql`SELECT ${o.league}, value ->> '$.listingId', value ->> '$.soldAt', value ->> '$.priceAmount', value ->> '$.priceCurrency', value ->> '$.chaosValue', value ->> '$.rateDivine', value ->> '$.rateExalted', value ->> '$.item', ${o.firstSeen}, value ->> '$.archiveFile', value ->> '$.archiveOffset', value ->> '$.archiveLength', value ->> '$.resultIndex' FROM json_each(${o.rowsJson}) WHERE true`,
    )
    .onConflict((oc) => oc.doNothing())
    .returning(['listing_id', 'sold_at'])
    .compile();

/** R11, E-S12c-1: one stamp per fresh own key, its evidence the ledger's amount and currency. */
export const insertStampsQuery = (o: {
  readonly league: string;
  readonly stampedAt: number;
  readonly keysJson: string;
}): CompiledQuery =>
  salesDb()
    .insertInto('sold_stamps')
    .columns(['league', 'listing_id', 'sold_at', 'stamped_at', 'evidence'])
    .expression(
      sql`SELECT ${o.league}, value ->> '$.listingId', value ->> '$.soldAt', ${o.stampedAt}, json_object('ledger', json_object('amount', value ->> '$.amount', 'currency', value ->> '$.currency')) FROM json_each(${o.keysJson})`,
    )
    .compile();

export const allOf = (db: Database.Database, q: CompiledQuery): unknown[] =>
  db.prepare(q.sql).all(...q.parameters);
export const runOf = (db: Database.Database, q: CompiledQuery): void => {
  db.prepare(q.sql).run(...q.parameters);
};
