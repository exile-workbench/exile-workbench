// The scanner's pick (S29 R2): one statement over listing_snapshots, read only (its writer is the trade module's ingest),
// and scan_runs. The query's earliest row decides its window and origin, so the scanner's own later rows never exclude a query.
// yagni: the earliest row per query walks the league's query-id index with no (league, ts) one (D-S29P-5); at 400,000 rows of the league it moves to the read worker (S9 R17).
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
import { z } from 'zod';
import { ListingIdSchema, QueryIdSchema, type QueryId } from '@exile-workbench/contracts';
import type { DB } from '../generated/db.generated.ts';
import type { ModuleTables } from '../generated/module-tables.ts';
import type { PickedQuery, PickInput } from './types.ts';

/** The module's two tables, and the trade module's listing_snapshots for reading. */
type ScannerDb = Pick<DB, ModuleTables['scanner'] | 'listing_snapshots'>;

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (pricing/queries.ts).
export const scannerDb = (): Kysely<ScannerDb> =>
  new Kysely<ScannerDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

export const allOf = (db: Database.Database, q: CompiledQuery): unknown[] =>
  db.prepare(q.sql).all(...q.parameters);

/** R2: an own-shop walk, a re-fetch of this module or an imported row is no search of the user's. */
const EXCLUDED_ORIGINS = ['shop-watch-', 'scanner-', 'export-pg'] as const;

// Compared by substr: `_` and `%` of a LIKE pattern are wildcards.
const originAllowed = () =>
  sql.join(
    EXCLUDED_ORIGINS.map((prefix) => sql`substr(f.origin, 1, ${prefix.length}) <> ${prefix}`),
    sql` AND `,
  );

/** R2: whether a listing_snapshots row is the user's own, as the trade settings name them. NOCASE folds ASCII only. */
const ownRow = (alias: 's' | 'x', ownAccounts: readonly string[]) => {
  const column = `${alias}.account_name`;
  const names = JSON.stringify(ownAccounts.filter((name) => name !== ''));
  return sql<number>`COALESCE(${sql.ref(column)} COLLATE NOCASE IN (SELECT value FROM json_each(${names})), 0)`;
};

/** The queries of the window, in pick order (R2). */
const withPicked = (o: PickInput) =>
  scannerDb()
    .with('firsts', (db) =>
      db
        .selectFrom('listing_snapshots')
        .select(['query_id', 'ts', 'origin'])
        .select(sql<number>`ROW_NUMBER() OVER (PARTITION BY query_id ORDER BY ts, id)`.as('nth'))
        .where('league', '=', o.league)
        .where('query_id', 'is not', null),
    )
    .with('picked', (db) =>
      db
        .selectFrom('firsts as f')
        .select(['f.query_id', 'f.ts as first_ts'])
        .select((eb) =>
          eb
            .selectFrom('scan_runs as r')
            .select(sql<number | null>`MAX(r.scanned_at_ms)`.as('ts'))
            .where('r.league', '=', o.league)
            .whereRef('r.query_id', '=', 'f.query_id')
            .as('last_scan_ts'),
        )
        .where('f.nth', '=', sql.lit(1))
        .where('f.ts', '>=', o.fromTs)
        .where('f.ts', '<=', o.toTs)
        .where(sql<boolean>`${originAllowed()}`)
        // A query of own listings only would hold its slot at every tick.
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('listing_snapshots as x')
              .select(sql.lit(1).as('one'))
              .where('x.league', '=', o.league)
              .whereRef('x.query_id', '=', 'f.query_id')
              .where(ownRow('x', o.ownAccounts), '=', sql.lit(0)),
          ),
        )
        .orderBy(sql`last_scan_ts IS NOT NULL`)
        .orderBy('last_scan_ts')
        .orderBy('first_ts')
        .orderBy('f.query_id')
        .limit(o.limit),
    );

export const pickQuery = (o: PickInput): CompiledQuery =>
  withPicked(o)
    .with('asked', (db) =>
      db
        .selectFrom('picked as p')
        // CROSS JOIN keeps SQLite's join order: `s` first would read the whole league a second time.
        .crossJoin('listing_snapshots as s')
        .select(['p.query_id', 's.listing_id'])
        .select(
          sql<number>`ROW_NUMBER() OVER (PARTITION BY p.query_id ORDER BY MIN(s.result_index), MIN(s.id))`.as(
            'nth',
          ),
        )
        .where('s.league', '=', o.league)
        .whereRef('s.query_id', '=', 'p.query_id')
        .groupBy(['p.query_id', 's.listing_id'])
        .having(sql<number>`MAX(${ownRow('s', o.ownAccounts)})`, '=', sql.lit(0)),
    )
    .selectFrom('picked as p')
    .innerJoin('asked as a', 'a.query_id', 'p.query_id')
    .innerJoin('listing_snapshots as n', (join) =>
      join.on('n.id', '=', (eb) =>
        eb
          .selectFrom('listing_snapshots as m')
          .select('m.id')
          .where('m.league', '=', o.league)
          .whereRef('m.listing_id', '=', 'a.listing_id')
          .orderBy('m.ts', 'desc')
          .orderBy('m.id', 'desc')
          .limit(sql.lit(1)),
      ),
    )
    .select([
      'p.query_id',
      'p.first_ts',
      'p.last_scan_ts',
      'a.listing_id',
      'n.ts as last_seen_at_ms',
      'n.price_amount',
      'n.price_currency',
    ])
    .where('a.nth', '<=', o.perQuery)
    .orderBy(sql`p.last_scan_ts IS NOT NULL`)
    .orderBy('p.last_scan_ts')
    .orderBy('p.first_ts')
    .orderBy('p.query_id')
    .orderBy('a.nth')
    .compile();

const RowsSchema = z.array(
  z.object({
    query_id: QueryIdSchema,
    first_ts: z.number(),
    last_scan_ts: z.number().nullable(),
    listing_id: ListingIdSchema,
    last_seen_at_ms: z.number(),
    price_amount: z.number().nullable(),
    price_currency: z.string().nullable(),
  }),
);

/** The rows come query by query, in pick order. */
export const pickQueries = (db: Database.Database, input: PickInput): PickedQuery[] => {
  const rows = RowsSchema.parse(allOf(db, pickQuery(input)));
  const byQuery = new Map<QueryId, (typeof rows)[number][]>();
  for (const row of rows) {
    const of = byQuery.get(row.query_id) ?? [];
    of.push(row);
    byQuery.set(row.query_id, of);
  }
  return [...byQuery.values()].flatMap((of) => {
    const [first] = of;
    return first === undefined
      ? []
      : [
          {
            queryId: first.query_id,
            firstTs: first.first_ts,
            lastScanTs: first.last_scan_ts,
            listings: of.map((row) => ({
              listingId: row.listing_id,
              lastSeenAtMs: row.last_seen_at_ms,
              askAmount: row.price_amount,
              askCurrency: row.price_currency,
            })),
          },
        ];
  });
};
