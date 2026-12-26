// The export's SQL (S11 R2, R7, R9, R18): session settings, the busy count, the snapshot, the catalog, keyset pages, counts and the image fetch. Every text begins with SELECT, SET, BEGIN or ROLLBACK.
import type { CatalogColumn, PlannedTable } from '../map/catalog.ts';
import type { JsonValue } from '../map/encode.ts';
import type { Query } from './port.ts';

/** R7: a page holds at most 500 rows. */
export const PAGE_ROWS = 500;

/**
 * A page also closes at 32 MiB of its values as the line writes them (each text, json and jsonb value as an escaped
 * JSON string), a single larger row alone: a page's lines are within the budget plus each line's envelope (its
 * table and column names), far under V8's ~512 MiB string limit. The writer's durable path checks no op size.
 */
export const PAGE_BYTES = 33_554_432;

const session = (text: string): Query => ({ text, values: [], plan: { kind: 'session' } });

/** R2: the three settings of the one connection. */
export const sessionSettings = (): readonly Query[] => [
  session('SET default_transaction_read_only = on'),
  session('SET statement_timeout = 120000'),
  session("SET application_name = 'ew-export-pg'"),
];

/** R2, word for word: other client backends on this database. */
export const busyCount = (): Query => ({
  text: "SELECT count(*) AS count FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'",
  values: [],
  plan: { kind: 'busy' },
});

export const beginSnapshot = (): Query =>
  session('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
export const rollback = (): Query => session('ROLLBACK');

/** R4: every table and partition of `public`, its parent and its columns in order. */
export const catalogQuery = (): Query => ({
  text: [
    'SELECT c.relname AS table_name, p.relname AS partition_of, a.attname AS column_name,',
    't.typname AS type_name, a.attndims AS dims',
    'FROM pg_class c',
    'JOIN pg_namespace n ON n.oid = c.relnamespace',
    'LEFT JOIN pg_inherits i ON i.inhrelid = c.oid',
    'LEFT JOIN pg_class p ON p.oid = i.inhparent',
    'JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped',
    'JOIN pg_type t ON t.oid = a.atttypid',
    "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')",
    'ORDER BY c.relname, a.attnum',
  ].join(' '),
  values: [],
  plan: { kind: 'catalog' },
});

/** An identifier from the catalog, double-quoted with `"` doubled. */
export const quoteIdent = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** R9's two image columns, by the png column's name. */
export const pngColumns = (png: string): { readonly sha256: string; readonly bytes: string } => ({
  sha256: `${png}__sha256`,
  bytes: `${png}__bytes`,
});

const JSON_TYPES: readonly string[] = ['json', 'jsonb'] as const;

const selectOf = (t: PlannedTable, column: CatalogColumn): string => {
  const name = quoteIdent(column.name);
  if (column.name === t.png) {
    const as = pngColumns(column.name);
    return `encode(sha256(${name}), 'hex') AS ${quoteIdent(as.sha256)}, length(${name}) AS ${quoteIdent(as.bytes)}`;
  }
  // R5: json and jsonb as the server's text, never re-serialized by the driver.
  return JSON_TYPES.includes(column.type) ? `${name}::text AS ${name}` : name;
};

/** The keyset `WHERE` of `after` and its marks, `$1` onwards. */
const keysetOf = (
  t: PlannedTable,
  after: readonly JsonValue[] | null,
): { readonly keys: readonly string[]; readonly where: string; readonly limitMark: string } => {
  const keys = t.key.map((column) => quoteIdent(column));
  const marks = t.key.map((_, i) => `$${String(i + 1)}`);
  const lhs = keys.length === 1 ? (keys[0] ?? '') : `(${keys.join(', ')})`;
  const rhs = marks.length === 1 ? (marks[0] ?? '') : `(${marks.join(', ')})`;
  return {
    keys,
    where: after === null ? '' : ` WHERE ${lhs} > ${rhs}`,
    limitMark: `$${String((after?.length ?? 0) + 1)}`,
  };
};

/** R7: keyset after `after` (none: from the start), key order, `limit` rows, never OFFSET. */
export const pageQuery = (
  t: PlannedTable,
  after: readonly JsonValue[] | null,
  limit: number,
): Query => {
  const { keys, where, limitMark } = keysetOf(t, after);
  const columns = t.columns.map((column) => selectOf(t, column)).join(', ');
  return {
    text: `SELECT ${columns} FROM ${quoteIdent(t.table)}${where} ORDER BY ${keys.join(', ')} LIMIT ${limitMark}`,
    values: [...(after ?? []), limit],
    plan: { kind: 'page', table: t.table, key: t.key, after, limit },
  };
};

/** R5's columns the line carries as a JSON string of their text: their probe escapes that text as the line does. */
const AS_STRING: readonly string[] = ['numeric', 'text', 'varchar', 'json', 'jsonb'] as const;

/** The byte bound's probe: each row's key and the JSON bytes its values take in the line (the image as its hash, not its bytes), in page order. */
export const sizesQuery = (
  t: PlannedTable,
  after: readonly JsonValue[] | null,
  limit: number,
): Query => {
  const { keys, where, limitMark } = keysetOf(t, after);
  const measured = t.columns.filter((column) => column.name !== t.png);
  const strings = measured.filter((column) => AS_STRING.includes(column.type));
  const sizes = measured.map((column) => {
    const name = quoteIdent(column.name);
    const value = AS_STRING.includes(column.type) ? `${name}::text` : name;
    return `coalesce(octet_length(to_json(${value})::text), 0)`;
  });
  const bytes = sizes.length === 0 ? '0' : sizes.join(' + ');
  return {
    text: `SELECT ${keys.join(', ')}, ${bytes} AS row_bytes FROM ${quoteIdent(t.table)}${where} ORDER BY ${keys.join(', ')} LIMIT ${limitMark}`,
    values: [...(after ?? []), limit],
    plan: {
      kind: 'sizes',
      table: t.table,
      key: t.key,
      after,
      limit,
      strings: strings.map((column) => column.name),
    },
  };
};

/** The first page's `after`: an append table starts after its watermark id, a full table from the start (R7). */
export const firstAfter = (
  t: PlannedTable,
  watermarkId: number | null,
): readonly JsonValue[] | null =>
  t.mode === 'append' && watermarkId !== null ? [watermarkId] : null;

/** R18: the source's count and time range. */
export const countQuery = (t: PlannedTable): Query => {
  const range =
    t.time === null
      ? ''
      : `, min(${quoteIdent(t.time)}) AS min_time, max(${quoteIdent(t.time)}) AS max_time`;
  return {
    text: `SELECT count(*) AS count${range} FROM ${quoteIdent(t.table)}`,
    values: [],
    plan: { kind: 'count', table: t.table, time: t.time },
  };
};

/** R9: one row's image bytes by id. */
export const pngQuery = (t: PlannedTable, id: number): Query => ({
  text: `SELECT ${quoteIdent(t.png ?? 'png')} AS png FROM ${quoteIdent(t.table)} WHERE "id" = $1`,
  values: [id],
  plan: { kind: 'png', table: t.table, id },
});

/** A census SELECT (Task 14), answered by the fake from its own map. */
export const selectQuery = (text: string): Query => ({
  text,
  values: [],
  plan: { kind: 'select' },
});
