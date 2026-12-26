// The deriver contract (S9 R24, R27): a table derived from archive lines, and the op that inserts a derived row only when its archive key is absent.
import type Database from 'better-sqlite3';
import type { ArchiveRef } from '../archive/types.ts';
import type { SqlOp } from '../writer/ops.ts';

/** One table derived from archive lines (S9 data). */
export type Deriver<Row> = {
  readonly table: string;
  readonly streams: readonly string[];
  /** The column holding the row's position in its line (`listing_snapshots`: `result_index`). */
  readonly lineIndexColumn: string;
  /** Columns an existing index covers, used by the absence check. */
  readonly lookup: readonly string[];
  /** Pure, `[]` for a line that yields no row. */
  readonly derive: (record: unknown, ref: ArchiveRef) => readonly Row[];
};

/** Values better-sqlite3 binds. No `bigint`: the op's byte count is a `JSON.stringify`, which throws on one. */
export type DerivedRow = Readonly<Record<string, string | number | null>>;

/** `inserted()` answers the rows the op's last `run` inserted (S9 R28's repair report). */
export type DerivedOp = SqlOp & { readonly inserted: () => number };

/** A queued op's fixed share of the queue bound beside its row bytes (S5 R20), as `trade/ingest.ts`. */
const OP_OVERHEAD_BYTES = 64;
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/u;

/** Identifiers come from code: a bad one is a code bug, not data, so it throws. */
export const quoted = (name: string): string => {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`deriver identifier ${JSON.stringify(name)} is not [a-z_][a-z0-9_]*`);
  }
  return `"${name}"`;
};

const absenceColumns = (deriver: Deriver<DerivedRow>): readonly string[] => [
  ...deriver.lookup,
  'archive_file',
  'archive_offset',
  deriver.lineIndexColumn,
];

/** R27: the lookup columns narrow by their index, the pointer columns decide. */
export const absenceSql = <Row extends DerivedRow>(deriver: Deriver<Row>): string => {
  const where = absenceColumns(deriver)
    .map((column) => `${quoted(column)} = ?`)
    .join(' AND ');
  return `SELECT 1 FROM ${quoted(deriver.table)} WHERE ${where} LIMIT 1`;
};

const valueOf = (row: DerivedRow, column: string): string | number | null => {
  const value = row[column];
  if (value === undefined) {
    throw new Error(`derived row has no column ${JSON.stringify(column)}`);
  }
  return value;
};

const insertSql = (table: string, row: DerivedRow): string => {
  const columns = Object.keys(row);
  const names = columns.map((column) => quoted(column)).join(', ');
  const marks = columns.map(() => '?').join(', ');
  return `INSERT INTO ${quoted(table)} (${names}) VALUES (${marks})`;
};

type Statements = {
  readonly absent: (row: DerivedRow) => boolean;
  readonly insert: (row: DerivedRow) => void;
};

const statements = (db: Database.Database, deriver: Deriver<DerivedRow>): Statements => {
  const check = db.prepare(absenceSql(deriver));
  const columns = absenceColumns(deriver);
  const inserts = new Map<string, Database.Statement>();
  return {
    absent: (row) => check.get(...columns.map((column) => valueOf(row, column))) === undefined,
    insert: (row) => {
      const sql = insertSql(deriver.table, row);
      const statement = inserts.get(sql) ?? db.prepare(sql);
      inserts.set(sql, statement);
      statement.run(...Object.values(row));
    },
  };
};

/** One archive line's derived rows as one op, or null for no rows (S9 R27). Runs inside the writer's transaction, no `await`. */
export const deriveOp = <Row extends DerivedRow>(
  deriver: Deriver<Row>,
  rows: readonly Row[],
  ref: ArchiveRef,
): DerivedOp | null => {
  if (rows.length === 0) {
    return null;
  }
  // Checked when the op is built, so a bad identifier fails at the call, not in the batch.
  absenceSql(deriver);
  const counter = { inserted: 0 };
  return {
    kind: deriver.table,
    bytes: Buffer.byteLength(JSON.stringify(rows), 'utf8') + OP_OVERHEAD_BYTES,
    // The rows are rebuildable from the line: the rejected line carries its pointer.
    row: {
      table: deriver.table,
      archive_file: ref.file,
      archive_offset: ref.offset,
      archive_length: ref.length,
      rows: rows.length,
    },
    run: (db) => {
      counter.inserted = 0;
      const sql = statements(db, deriver);
      for (const row of rows) {
        if (sql.absent(row)) {
          sql.insert(row);
          counter.inserted += 1;
        }
      }
    },
    inserted: () => counter.inserted,
  };
};
