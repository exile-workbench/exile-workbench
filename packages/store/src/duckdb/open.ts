// The grading child's DuckDB (S18 R4): one in-memory instance capped at 2 threads and 1 GB, no extension installed or loaded. The only importer of @duckdb/node-api.
import {
  DuckDBInstance,
  jsToDuckDBValue,
  type DuckDBConnection,
  type DuckDBType,
  type DuckDBValue,
} from '@duckdb/node-api';
import type { Result } from '@exile-workbench/contracts';

/** A bound value or an appended cell: DuckDB infers a bound value's type, a cell converts to its column's type. */
export type DbCell = string | number | bigint | boolean | null;

export type GradingDb = {
  readonly run: (sql: string, params?: readonly DbCell[]) => Promise<void>;
  /** Rows as plain objects, BIGINT and HUGEINT values read as numbers. */
  readonly all: <T>(sql: string, params?: readonly DbCell[]) => Promise<readonly T[]>;
  /** Appends `rows` (cells in `columns` order, which must be the table's full column order) and flushes. */
  readonly appendRows: (
    table: string,
    columns: readonly string[],
    rows: readonly (readonly DbCell[])[],
  ) => Promise<void>;
  readonly close: () => void;
};

export type DuckDbError = { readonly kind: 'duckdb'; readonly detail: string };

// R4: the game shares the PC, and an offline friend install cannot download an extension (ADR-0002:95).
const settingsOf = (tempDir: string): Record<string, string> => ({
  threads: '2',
  memory_limit: '1GB',
  temp_directory: tempDir,
  autoinstall_known_extensions: 'false',
  autoload_known_extensions: 'false',
  allow_community_extensions: 'false',
});

const plain = (value: unknown): unknown => (typeof value === 'bigint' ? Number(value) : value);

const plainRow = (row: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [key, plain(value)]));

const values = (params: readonly DbCell[] | undefined): DuckDBValue[] | undefined =>
  params === undefined ? undefined : [...params];

const columnNames = async (conn: DuckDBConnection, table: string): Promise<readonly string[]> => {
  const reader = await conn.runAndReadAll(
    'SELECT column_name FROM duckdb_columns() WHERE table_name = $1 ORDER BY column_index',
    [table],
  );
  return reader.getColumnsJS()[0]?.map((name) => (typeof name === 'string' ? name : '')) ?? [];
};

const typeAt = (types: readonly DuckDBType[], index: number): DuckDBType => {
  const type = types[index];
  if (type === undefined) {
    throw new Error(
      `appendRows: a row has more cells than the table's ${String(types.length)} columns`,
    );
  }
  return type;
};

const appendRowsOf =
  (conn: DuckDBConnection): GradingDb['appendRows'] =>
  async (table, columns, rows) => {
    const names = await columnNames(conn, table);
    if (names.join('\u0000') !== columns.join('\u0000')) {
      throw new Error(
        `appendRows ${table}: columns ${columns.join(',')} are not ${names.join(',')}`,
      );
    }
    const appender = await conn.createAppender(table);
    try {
      const types = names.map((_, index) => appender.columnType(index));
      for (const row of rows) {
        row.forEach((cell, index) => {
          const type = typeAt(types, index);
          appender.appendValue(jsToDuckDBValue(cell, type), type);
        });
        appender.endRow();
      }
      appender.flushSync();
    } finally {
      appender.closeSync();
    }
  };

const dbOf = (instance: DuckDBInstance, conn: DuckDBConnection): GradingDb => ({
  run: async (sql, params) => {
    await conn.run(sql, values(params));
  },
  all: async <T>(sql: string, params?: readonly DbCell[]): Promise<readonly T[]> => {
    const reader = await conn.runAndReadAll(sql, values(params));
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the caller's SELECT names the row shape, as better-sqlite3's all<T>
    return reader.getRowObjectsJS().map(plainRow) as unknown as readonly T[];
  },
  appendRows: appendRowsOf(conn),
  close: () => {
    conn.closeSync();
    instance.closeSync();
  },
});

const refused = (error: unknown): Result<never, DuckDbError> => ({
  ok: false,
  error: { kind: 'duckdb', detail: error instanceof Error ? error.message : String(error) },
});

/** Opens the in-memory instance with R4's settings. Parquet is built into the binding: nothing is installed. */
export const openDuckDb = async (opts: {
  readonly tempDir: string;
}): Promise<Result<GradingDb, DuckDbError>> => {
  try {
    const instance = await DuckDBInstance.create(':memory:', settingsOf(opts.tempDir));
    const conn = await instance.connect();
    return { ok: true, value: dbOf(instance, conn) };
  } catch (error) {
    return refused(error);
  }
};
