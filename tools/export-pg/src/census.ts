// The census (S11 R22): inside the snapshot, per table its count, time range and size, S13 R20's counts word for word and S11's own counts. Every query is a SELECT, a query whose table or column is absent is recorded as absent, never sent.
import type { Game } from '@exile-workbench/contracts';
import { EXCLUDED_SOLD_AT } from '@exile-workbench/store';
import { checkCatalog, type CatalogTable } from './map/catalog.ts';
import type { JsonValue } from './map/encode.ts';
import { numberOf } from './pg/cells.ts';
import type { CensusAnswer, PgPort } from './pg/port.ts';
import { quoteIdent } from './pg/sql.ts';

type Needs = Readonly<Record<string, readonly string[]>>;

/** One census SELECT and the tables and columns it reads. */
type CensusQuery = { readonly name: string; readonly text: string; readonly needs: Needs };

/** S13 R20 (`prereg-s13-old-liquidity-archive.md`), word for word. */
export const S13_QUERIES: readonly CensusQuery[] = [
  {
    name: 'agent_items_with_rung_totals',
    text: `SELECT COUNT(*) AS agent_items_with_rung_totals FROM agent_price_items WHERE answer::text LIKE '%"totalBefore"%' OR ladder::text LIKE '%"totalBefore"%'`,
    needs: { agent_price_items: ['answer', 'ladder'] },
  },
  {
    name: 'price_checks_with_rung_totals',
    text: `SELECT COUNT(*) AS price_checks_with_rung_totals FROM price_checks WHERE answer::text LIKE '%"totalBefore"%' OR ladder::text LIKE '%"totalBefore"%'`,
    needs: { price_checks: ['answer', 'ladder'] },
  },
  {
    name: 'suggest_steps',
    text: 'SELECT COUNT(*) AS suggest_steps, MIN(ts) AS first_ts, MAX(ts) AS last_ts FROM suggest_steps',
    needs: { suggest_steps: ['ts'] },
  },
  {
    name: 'samples_with_totals',
    text: 'SELECT COUNT(*) AS samples_with_totals, MIN(ts) AS first_ts, MAX(ts) AS last_ts FROM liquidity_samples WHERE total_before IS NOT NULL',
    needs: { liquidity_samples: ['ts', 'total_before'] },
  },
  {
    name: 'mod_liquidity_rows',
    text: 'SELECT COUNT(*) AS mod_liquidity_rows FROM mod_liquidity',
    needs: { mod_liquidity: [] },
  },
  {
    name: 'nt_keys',
    text: "SELECT COUNT(*) AS nt_keys FROM mod_liquidity WHERE stat_id LIKE 'nt:%'",
    needs: { mod_liquidity: ['stat_id'] },
  },
  {
    name: 'categories',
    text: 'SELECT DISTINCT category FROM mod_liquidity ORDER BY category',
    needs: { mod_liquidity: ['category'] },
  },
  {
    name: 'leagues',
    text: 'SELECT DISTINCT league FROM mod_liquidity ORDER BY league',
    needs: { mod_liquidity: ['league'] },
  },
] as const;

/** S11's own counts (`prereg-s11-export-pg.md`). */
export const s11Queries = (): readonly CensusQuery[] => [
  {
    name: 'purposes',
    text: 'SELECT purpose, COUNT(*) AS n FROM agent_price_items GROUP BY purpose ORDER BY purpose',
    needs: { agent_price_items: ['purpose'] },
  },
  {
    name: 'answer_statuses',
    text: 'SELECT answer_status, COUNT(*) AS n FROM agent_price_items GROUP BY answer_status ORDER BY answer_status',
    needs: { agent_price_items: ['answer_status'] },
  },
  {
    name: 'old_price_checks',
    text: 'SELECT COUNT(*) AS old_price_checks FROM price_checks',
    needs: { price_checks: [] },
  },
  {
    name: 'raw_null',
    text: 'SELECT COUNT(*) AS raw_null FROM listing_snapshots WHERE raw IS NULL',
    needs: { listing_snapshots: ['raw'] },
  },
  {
    name: 'excluded_stamps',
    text: `SELECT COUNT(*) AS excluded_stamps FROM my_listings WHERE sold_at = ANY(ARRAY[${EXCLUDED_SOLD_AT.join(', ')}]::bigint[])`,
    needs: { my_listings: ['sold_at'] },
  },
  {
    name: 'sales_skipped',
    text: 'SELECT COUNT(*) AS sales_skipped FROM merchant_sales WHERE price_amount IS NULL OR price_currency IS NULL OR item IS NULL',
    needs: { merchant_sales: ['price_amount', 'price_currency', 'item'] },
  },
];

/** S36 R14: a PoE1 census adds the stash snapshots by state, the excluded items and the old panel checks' range. */
export const poe1Queries = (): readonly CensusQuery[] => [
  {
    name: 'stash_snapshots_by_state',
    text: 'SELECT COUNT(*) FILTER (WHERE closed_ms IS NULL) AS open, COUNT(*) FILTER (WHERE closed_ms IS NOT NULL AND hidden_at_ms IS NOT NULL) AS hidden, COUNT(*) FILTER (WHERE closed_ms IS NOT NULL AND hidden_at_ms IS NULL) AS closed FROM stash_snapshots',
    needs: { stash_snapshots: ['closed_ms', 'hidden_at_ms'] },
  },
  {
    name: 'excluded_items',
    text: 'SELECT COUNT(*) AS excluded_items FROM stash_snapshot_items WHERE excluded_at IS NOT NULL',
    needs: { stash_snapshot_items: ['excluded_at'] },
  },
  {
    name: 'price_checks_range',
    text: 'SELECT COUNT(*) AS price_checks_range, MIN(ts) AS first_ts, MAX(ts) AS last_ts FROM price_checks',
    needs: { price_checks: ['ts'] },
  },
];

const ABSENT = 'absent';

type Row = Readonly<Record<string, unknown>>;

const textOf = (value: unknown): JsonValue => (typeof value === 'string' ? value : null);

const present = (catalog: readonly CatalogTable[], needs: Needs): boolean =>
  Object.entries(needs).every(([table, columns]) => {
    const found = catalog.find((t) => t.table === table && t.partitionOf === null);
    return found !== undefined && columns.every((c) => found.columns.some((col) => col.name === c));
  });

type Shaper = (rows: readonly Row[]) => JsonValue;

const countOf =
  (column: string): Shaper =>
  (rows) =>
    numberOf(rows[0]?.[column]);

const rangeOf =
  (column: string): Shaper =>
  (rows) => ({
    count: numberOf(rows[0]?.[column]),
    first_ts: numberOf(rows[0]?.['first_ts']),
    last_ts: numberOf(rows[0]?.['last_ts']),
  });

const valuesOf =
  (column: string): Shaper =>
  (rows) =>
    rows.map((row) => textOf(row[column]));

const groupsOf =
  (column: string): Shaper =>
  (rows) =>
    rows.map((row) => ({ value: textOf(row[column]), n: numberOf(row['n']) }));

/** How one query's rows are recorded: a count, a count with a time range, a value list or value counts. */
const shaperFor = (name: string): Shaper => {
  switch (name) {
    case 'suggest_steps':
    case 'samples_with_totals':
    case 'price_checks_range':
      return rangeOf(name);
    case 'stash_snapshots_by_state':
      return (rows) => ({
        open: numberOf(rows[0]?.['open']),
        hidden: numberOf(rows[0]?.['hidden']),
        closed: numberOf(rows[0]?.['closed']),
      });
    case 'categories':
      return valuesOf('category');
    case 'leagues':
      return valuesOf('league');
    case 'purposes':
      return groupsOf('purpose');
    case 'answer_statuses':
      return groupsOf('answer_status');
    default:
      return countOf(name);
  }
};

const runQueries = async (
  pg: PgPort,
  catalog: readonly CatalogTable[],
  queries: readonly CensusQuery[],
): Promise<Record<string, JsonValue>> => {
  const out: Record<string, JsonValue> = {};
  for (const query of queries) {
    // A failed statement aborts the snapshot transaction: an absent table or column is judged first.
    out[query.name] = present(catalog, query.needs)
      ? shaperFor(query.name)(await pg.select(query.text))
      : ABSENT;
  }
  return out;
};

const literal = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** R22: a partitioned parent holds 0 bytes itself, its partitions are summed. */
export const sizeQuery = (table: string, shape: { readonly partitioned: boolean }): string =>
  shape.partitioned
    ? `SELECT sum(pg_total_relation_size(relid)) AS bytes FROM pg_partition_tree(${literal(quoteIdent(table))})`
    : `SELECT pg_total_relation_size(${literal(quoteIdent(table))}) AS bytes`;

/** R22: the census object, read inside the port's snapshot, no store opened. */
export const runCensus = async (pg: PgPort, game: Game = 'poe2'): Promise<CensusAnswer> => {
  const catalog = await pg.catalog();
  const checked = checkCatalog(catalog);
  if (!checked.ok) {
    throw new Error(`census: ${checked.reason}`);
  }
  const parents = new Set(catalog.flatMap((t) => (t.partitionOf === null ? [] : [t.partitionOf])));
  const tables: JsonValue[] = [];
  for (const t of checked.plan.filter((p) => p.state === 'present')) {
    const stats = await pg.stats(t);
    const [size] = await pg.select(sizeQuery(t.table, { partitioned: parents.has(t.table) }));
    tables.push({
      table: t.table,
      count: stats.count,
      minTime: stats.minTime,
      maxTime: stats.maxTime,
      bytes: numberOf(size?.['bytes']),
    });
  }
  return {
    v: 1,
    tables,
    s13: await runQueries(pg, catalog, S13_QUERIES),
    ...(await runQueries(pg, catalog, s11Queries())),
    ...(game === 'poe1' ? await runQueries(pg, catalog, poe1Queries()) : {}),
  };
};
