// The snapshot loader: the league's rows of five tables of the snapshot copy (six for PoE1), read by better-sqlite3 and appended into DuckDB `s_<table>` tables; an absent table reads empty.
import type { Game } from '@exile-workbench/contracts';
import type { ReadConnection } from '../read-conn.ts';
import type { DbCell, GradingDb } from './open.ts';

type Column = {
  readonly name: string;
  /** The DuckDB column type of `s_<table>`. */
  readonly duck: string;
};

export type SnapshotRead = {
  readonly table: string;
  /** Each SQLite column the SELECT reads and its type in `db.generated.ts` (a test pins them). */
  readonly reads: Readonly<Record<string, string>>;
  readonly columns: readonly Column[];
  /** One `?`: the league. */
  readonly select: string;
};

const col = (name: string, duck: string): Column => ({ name, duck });

const CHECKS_SELECT = `SELECT id, ts, kind, origin, item_hash, item_text, category, status, answer_v, rules_v,
      json_extract(answer, '$.band.low') AS band_low,
      json_extract(answer, '$.rates.divine') AS rate_divine,
      json_extract(answer, '$.rates.exalted') AS rate_exalted,
      json(json_extract(answer, '$.modVector')) AS mod_vector,
      json_extract(answer, '$.price.amount') AS price_chaos`;
const CHECKS_FROM = 'FROM price_checks WHERE league = ? ORDER BY id';

export const SNAPSHOT_READS: readonly SnapshotRead[] = [
  {
    table: 'price_checks',
    reads: {
      id: 'Generated<number | null>',
      ts: 'number',
      kind: 'string',
      origin: 'string',
      item_hash: 'string',
      item_text: 'string',
      category: 'string | null',
      status: 'string | null',
      answer_v: 'number | null',
      rules_v: 'number | null',
      answer: 'string | null',
      league: 'string | null',
    },
    columns: [
      col('id', 'BIGINT'),
      col('ts', 'BIGINT'),
      col('kind', 'VARCHAR'),
      col('origin', 'VARCHAR'),
      col('item_hash', 'VARCHAR'),
      col('item_text', 'VARCHAR'),
      col('category', 'VARCHAR'),
      col('status', 'VARCHAR'),
      col('answer_v', 'INTEGER'),
      col('rules_v', 'INTEGER'),
      col('band_low', 'DOUBLE'),
      col('rate_divine', 'DOUBLE'),
      col('rate_exalted', 'DOUBLE'),
      col('mod_vector', 'VARCHAR'),
      col('price_chaos', 'DOUBLE'),
    ],
    select: `${CHECKS_SELECT} ${CHECKS_FROM}`,
  },
  {
    table: 'market_watch_runs',
    reads: {
      check_id: 'Generated<number | null>',
      ts: 'number',
      listing_id: 'string',
      league: 'string',
    },
    columns: [col('check_id', 'BIGINT'), col('ts', 'BIGINT'), col('listing_id', 'VARCHAR')],
    select:
      'SELECT check_id, ts, listing_id FROM market_watch_runs WHERE league = ? ORDER BY check_id',
  },
  {
    table: 'market_vanishes',
    reads: {
      prior_check_id: 'number',
      mod_vector: 'string',
      ask_chaos: 'number | null',
      listing_id: 'string',
      league: 'string',
    },
    columns: [
      col('prior_check_id', 'BIGINT'),
      col('mod_vector', 'VARCHAR'),
      col('ask_chaos', 'DOUBLE'),
      col('listing_id', 'VARCHAR'),
    ],
    select:
      'SELECT prior_check_id, mod_vector, ask_chaos, listing_id FROM market_vanishes WHERE league = ? ORDER BY id',
  },
  {
    table: 'merchant_sales',
    reads: {
      listing_id: 'string',
      sold_at: 'number',
      price_amount: 'number',
      price_currency: 'string',
      archive_file: 'string',
      league: 'string',
    },
    columns: [
      col('listing_id', 'VARCHAR'),
      col('sold_at', 'BIGINT'),
      col('price_amount', 'DOUBLE'),
      col('price_currency', 'VARCHAR'),
      col('archive_file', 'VARCHAR'),
    ],
    select:
      'SELECT listing_id, sold_at, price_amount, price_currency, archive_file FROM merchant_sales WHERE league = ? ORDER BY sold_at, listing_id',
  },
  {
    table: 'listing_snapshots',
    reads: {
      ts: 'number',
      listing_id: 'string',
      price_amount: 'number | null',
      price_currency: 'string | null',
      league: 'string',
    },
    columns: [
      col('ts', 'BIGINT'),
      col('listing_id', 'VARCHAR'),
      col('price_amount', 'DOUBLE'),
      col('price_currency', 'VARCHAR'),
    ],
    select:
      'SELECT ts, listing_id, price_amount, price_currency FROM listing_snapshots WHERE league = ? ORDER BY id',
  },
] as const;

/** The scan's vanishes: the one place grading names that table's SQLite columns. */
const SCAN_VANISHES: SnapshotRead = {
  table: 'scan_vanishes',
  reads: {
    vanished_at_ms: 'number',
    listing_id: 'string',
    query_id: 'string',
    ask_amount: 'number | null',
    ask_currency: 'string | null',
    league: 'string',
  },
  columns: [
    col('listing_id', 'VARCHAR'),
    col('query_id', 'VARCHAR'),
    col('ts', 'BIGINT'),
    col('ask_amount', 'DOUBLE'),
    col('ask_currency', 'VARCHAR'),
  ],
  select:
    'SELECT listing_id, query_id, vanished_at_ms AS ts, ask_amount, ask_currency FROM scan_vanishes WHERE league = ? ORDER BY id',
} as const;

/** The user's own listings, so that none of them is a stranger's vanish. */
const MY_LISTINGS: SnapshotRead = {
  table: 'my_listings',
  reads: { listing_id: 'string', league: 'string' },
  columns: [col('listing_id', 'VARCHAR')],
  select: 'SELECT listing_id FROM my_listings WHERE league = ? ORDER BY listing_id',
} as const;

/** A PoE1 check's answer names its query, the one match of a scan vanish. */
const withQueryId = (read: SnapshotRead): SnapshotRead => ({
  ...read,
  columns: [...read.columns, col('query_id', 'VARCHAR')],
  select: `${CHECKS_SELECT}, json_extract(answer, '$.queryId') AS query_id ${CHECKS_FROM}`,
});

/** The tables a game's grading reads: PoE2's list, PoE1's with the query ids, the scan vanishes and the own listings. */
export const snapshotReadsOf = (game: Game): readonly SnapshotRead[] =>
  game === 'poe2'
    ? SNAPSHOT_READS
    : [
        ...SNAPSHOT_READS.map((read) => (read.table === 'price_checks' ? withQueryId(read) : read)),
        SCAN_VANISHES,
        MY_LISTINGS,
      ];

const BATCH_ROWS = 2_000;

/** A SQLite value as a DuckDB cell: the tables read no BLOB. */
const cell = (value: unknown): DbCell =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint'
    ? value
    : null;

const present = (conn: ReadConnection, table: string): boolean =>
  conn.db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table) !==
  undefined;

const loadOne = async (
  conn: ReadConnection,
  db: GradingDb,
  read: SnapshotRead & { readonly league: string; readonly into: string },
): Promise<number> => {
  const names = read.columns.map((c) => c.name);
  // yagni: one league's rows of one table in memory (budget 10,000 checks); page by rowid when a league outgrows it.
  const rows = conn.db.prepare(read.select).raw(true).all(read.league);
  for (let at = 0; at < rows.length; at += BATCH_ROWS) {
    const batch = rows
      .slice(at, at + BATCH_ROWS)
      .map((row) => (Array.isArray(row) ? row.map(cell) : []));
    await db.appendRows(read.into, names, batch);
  }
  return rows.length;
};

/** Creates `into` and fills it with the league's rows of `read`: their count, null when the copy lacks the table (`into` stays empty). */
export const loadTable = async (input: {
  readonly conn: ReadConnection;
  readonly db: GradingDb;
  readonly league: string;
  readonly read: SnapshotRead;
  readonly into: string;
}): Promise<number | null> => {
  const { conn, db, league, read, into } = input;
  const ddl = read.columns.map((c) => `${c.name} ${c.duck}`).join(', ');
  await db.run(`CREATE TABLE ${into} (${ddl})`);
  return present(conn, read.table) ? loadOne(conn, db, { ...read, league, into }) : null;
};

/** Creates and fills each `s_<table>` with the league's rows of the snapshot copy. */
export const loadSnapshotRows = async (input: {
  readonly conn: ReadConnection;
  readonly db: GradingDb;
  readonly league: string;
  /** Absent = `poe2`. */
  readonly game?: Game;
}): Promise<{
  readonly absentTables: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
}> => {
  const absentTables: string[] = [];
  const counts: Record<string, number> = {};
  for (const read of snapshotReadsOf(input.game ?? 'poe2')) {
    const loaded = await loadTable({ ...input, read, into: `s_${read.table}` });
    if (loaded === null) {
      absentTables.push(read.table);
    }
    counts[read.table] = loaded ?? 0;
  }
  return { absentTables, counts };
};
