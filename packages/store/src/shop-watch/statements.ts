// The shop-watch statements (S12a, ADR-0007): each built by a compile-only Kysely over the module's three tables and
// run on better-sqlite3 as compiled. Every value is bound; an id list is one `json_each` over a bound JSON array.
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
import type { GoneKind, ShopPollWrite } from './types.ts';

type ShopDb = Pick<DB, ModuleTables['shop-watch']>;

// A compile-only Kysely: no driver ever runs a query, the compiled SQL runs on better-sqlite3 (pricing/queries.ts).
const shopDb = (): Kysely<ShopDb> =>
  new Kysely<ShopDb>({
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });

/** One `IN (SELECT value FROM json_each(?))` term over a bound JSON array of ids. */
const inIds = (column: string, idsJson: string) =>
  sql<boolean>`${sql.ref(column)} IN (SELECT value FROM json_each(${idsJson}))`;

const pollsOf = (league: string, account: string) =>
  shopDb().selectFrom('shop_polls').where('league', '=', league).where('account', '=', account);

// R22: the three judge reads, each a LIMIT on its own index. A partial index needs its predicate as a literal, so
// `baseline = 1` and the limits are written in, never bound.
export const baselineQuery = (league: string, account: string): CompiledQuery =>
  pollsOf(league, account)
    .select(['id', 'ts', 'total', 'delisted'])
    .where('baseline', '=', sql.lit(1))
    .orderBy('id', 'desc')
    .limit(sql.lit(2))
    .compile();
export const observedQuery = (league: string, account: string): CompiledQuery =>
  pollsOf(league, account)
    .select('total')
    .where('total', 'is not', null)
    .where('collapse_polls', 'is', null)
    .orderBy('id', 'desc')
    .limit(sql.lit(1))
    .compile();
export const newestPollQuery = (league: string, account: string): CompiledQuery =>
  pollsOf(league, account)
    .select(['collapse_total', 'collapse_polls'])
    .orderBy('id', 'desc')
    .limit(sql.lit(1))
    .compile();

const POLL_COLUMNS = [
  'id',
  'ts',
  'league',
  'account',
  'total',
  'searched',
  'resolved',
  'seen',
  'searches',
  'fetches',
  'stopped',
  'baseline',
  'delisted',
  'refusal',
  'collapse_total',
  'collapse_polls',
  'stamped',
  'added',
  'stock_hash',
  'evidence',
] as const;

export const newestPollsQuery = (q: {
  readonly league: string;
  readonly account: string;
  readonly n: number;
}): CompiledQuery =>
  pollsOf(q.league, q.account).select(POLL_COLUMNS).orderBy('id', 'desc').limit(q.n).compile();

const LISTING_COLUMNS = [
  'league',
  'listing_id',
  'account',
  'first_seen_ms',
  'last_seen_ms',
  'gone_at_ms',
  'gone_kind',
] as const;

export const listingsQuery = (q: {
  readonly league: string;
  readonly account: string;
  readonly gone: boolean;
}): CompiledQuery => {
  const all = shopDb()
    .selectFrom('my_listings')
    .select(LISTING_COLUMNS)
    .where('league', '=', q.league)
    .where('account', '=', q.account);
  return (q.gone ? all : all.where('gone_at_ms', 'is', null))
    .orderBy('first_seen_ms')
    .orderBy('listing_id')
    .compile();
};

/** R15: the newest ask per listing by at_ms, then id, whose account is the listing's own. */
export const newestAsksQuery = (league: string, idsJson: string): CompiledQuery =>
  shopDb()
    .selectFrom((eb) =>
      eb
        .selectFrom('my_listing_asks as a')
        .innerJoin('my_listings as l', (join) =>
          join
            .onRef('l.league', '=', 'a.league')
            .onRef('l.listing_id', '=', 'a.listing_id')
            .onRef('l.account', '=', 'a.account'),
        )
        .selectAll('a')
        .select(
          sql<number>`ROW_NUMBER() OVER (PARTITION BY a.listing_id ORDER BY a.at_ms DESC, a.id DESC)`.as(
            'rn',
          ),
        )
        .where('a.league', '=', league)
        .where(inIds('a.listing_id', idsJson))
        .as('ranked'),
    )
    .select([
      'listing_id',
      'at_ms',
      'amount',
      'currency',
      'price_type',
      'indexed_at_ms',
      'archive_file',
      'archive_offset',
      'archive_length',
      'result_index',
    ])
    .where('rn', '=', sql.lit(1))
    .compile();

export const insertPollQuery = (p: ShopPollWrite['poll']): CompiledQuery =>
  shopDb()
    .insertInto('shop_polls')
    .values({
      ts: p.ts,
      league: p.league,
      account: p.account,
      total: p.total,
      searched: p.searched,
      resolved: p.resolved,
      seen: p.seen,
      searches: p.searches,
      fetches: p.fetches,
      stopped: p.stopped,
      baseline: p.baseline ? 1 : 0,
      delisted: p.delisted ? 1 : 0,
      refusal: p.refusal,
      collapse_total: p.collapseTotal,
      collapse_polls: p.collapsePolls,
      stamped: p.stamped,
      added: p.added,
      stock_hash: p.stockHash,
      evidence: p.evidence,
    })
    .compile();

export const relistedQuery = (league: string, idsJson: string): CompiledQuery =>
  shopDb()
    .selectFrom('my_listings')
    .select(['listing_id', 'gone_poll_id'])
    .where('league', '=', league)
    .where('gone_at_ms', 'is not', null)
    .where(inIds('listing_id', idsJson))
    .orderBy('listing_id')
    .compile();

// R17, R21: a sighting moves last_seen_ms and clears a gone stamp.
export const seenQuery = (o: {
  readonly ts: number;
  readonly league: string;
  readonly idsJson: string;
}): CompiledQuery =>
  shopDb()
    .updateTable('my_listings')
    .set({ last_seen_ms: o.ts, gone_at_ms: null, gone_kind: null, gone_poll_id: null })
    .where('league', '=', o.league)
    .where(inIds('listing_id', o.idsJson))
    .compile();

// R17: an id with no row gets one, first and last sighting this poll. WHERE true lets SQLite read the upsert clause.
export const addQuery = (o: {
  readonly league: string;
  readonly account: string;
  readonly ts: number;
  readonly idsJson: string;
}): CompiledQuery =>
  shopDb()
    .insertInto('my_listings')
    .columns(['league', 'listing_id', 'account', 'first_seen_ms', 'last_seen_ms'])
    .expression(
      sql`SELECT ${o.league}, value, ${o.account}, ${o.ts}, ${o.ts} FROM json_each(${o.idsJson}) WHERE true`,
    )
    .onConflict((oc) => oc.doNothing())
    .compile();

// R20: a stamp lands only on a row still listed.
export const stampQuery = (o: {
  readonly ts: number;
  readonly kind: GoneKind;
  readonly pollId: number | null;
  readonly league: string;
  readonly idsJson: string;
}): CompiledQuery =>
  shopDb()
    .updateTable('my_listings')
    .set({ gone_at_ms: o.ts, gone_kind: o.kind, gone_poll_id: o.pollId })
    .where('league', '=', o.league)
    .where('gone_at_ms', 'is', null)
    .where(inIds('listing_id', o.idsJson))
    .compile();

export const allOf = (db: Database.Database, q: CompiledQuery): unknown[] =>
  db.prepare(q.sql).all(...q.parameters);
export const getOf = (db: Database.Database, q: CompiledQuery): unknown =>
  db.prepare(q.sql).get(...q.parameters);
export const runOf = (db: Database.Database, q: CompiledQuery): void => {
  db.prepare(q.sql).run(...q.parameters);
};
