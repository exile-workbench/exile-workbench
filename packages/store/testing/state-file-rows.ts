// Test-only rows in and out of a migrated state database: every table the real migrations made gets rows, a dump compares two copies.
import Database from 'better-sqlite3';
import { z } from 'zod';

/** sqlite_schema, user_version, page_size and every table's rows ordered by primary key (S9 R45's comparison). */
export type StateDump = {
  readonly schema: readonly unknown[];
  readonly userVersion: unknown;
  readonly pageSize: unknown;
  readonly rows: Readonly<Record<string, readonly unknown[]>>;
};

const ColumnSchema = z.looseObject({
  name: z.string(),
  type: z.string(),
  notnull: z.number(),
  pk: z.number(),
});
type Column = z.infer<typeof ColumnSchema>;
const NameSchema = z.looseObject({ name: z.string() });

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;

const tablesOf = (db: Database.Database): readonly string[] =>
  z
    .array(NameSchema)
    .parse(
      db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all(),
    )
    .map((row) => row.name);

const columnsOf = (db: Database.Database, table: string): readonly Column[] =>
  z.array(ColumnSchema).parse(db.prepare('SELECT * FROM pragma_table_info(?)').all(table));

// A value by declared type, written as text: a STRICT column converts '1000' and '0.25' losslessly to
// INTEGER and REAL, and the label keeps text keys unique.
const cellText = (type: string, row: number, label: string): string => {
  if (type === 'INTEGER') {
    return String(1000 + row);
  }
  if (type === 'REAL') {
    return String(row + 0.25);
  }
  return `${label}.${String(row)}`;
};

/**
 * `rowsPerTable` rows into every table of `db`, one transaction, bound values only; the last row leaves every
 * nullable non-key column NULL. The schema is the one the migrations made: a database with no table is refused.
 * Returns the seeded tables.
 */
export const seedEveryTable = (db: Database.Database, rowsPerTable: number): readonly string[] => {
  const tables = tablesOf(db);
  if (tables.length === 0) {
    throw new Error('seedEveryTable: no table, apply the real migrations first');
  }
  db.transaction(() => {
    for (const table of tables) {
      const columns = columnsOf(db, table);
      const names = columns.map((c) => quote(c.name)).join(', ');
      const marks = columns.map(() => '?').join(', ');
      const insert = db.prepare(`INSERT INTO ${quote(table)} (${names}) VALUES (${marks})`);
      for (let row = 0; row < rowsPerTable; row += 1) {
        const last = row === rowsPerTable - 1;
        const cells = columns.map((c) =>
          last && c.notnull === 0 && c.pk === 0
            ? null
            : cellText(c.type, row, `${table}.${c.name}`),
        );
        insert.run(...cells);
      }
    }
  }).immediate();
  return tables;
};

/** The comparison dump of `db`. */
export const dumpDatabase = (db: Database.Database): StateDump => {
  const rows = Object.fromEntries(
    tablesOf(db).map((table) => {
      const key = columnsOf(db, table)
        .filter((c) => c.pk > 0)
        .toSorted((a, b) => a.pk - b.pk)
        .map((c) => quote(c.name));
      const order = key.length > 0 ? key.join(', ') : 'rowid';
      return [table, db.prepare(`SELECT * FROM ${quote(table)} ORDER BY ${order}`).all()];
    }),
  );
  return {
    schema: db.prepare('SELECT * FROM sqlite_schema ORDER BY type, name').all(),
    userVersion: db.pragma('user_version', { simple: true }),
    pageSize: db.pragma('page_size', { simple: true }),
    rows,
  };
};

/** seedEveryTable on the state file at `path`, a file the daemon's own open already migrated. */
export const seedStateFile = (path: string, rowsPerTable: number): readonly string[] => {
  const db = new Database(path);
  try {
    return seedEveryTable(db, rowsPerTable);
  } finally {
    db.close();
  }
};

/** dumpDatabase over a read-only connection to the state file at `path`. */
export const dumpStateFile = (path: string): StateDump => {
  const db = new Database(path, { readonly: true });
  try {
    return dumpDatabase(db);
  } finally {
    db.close();
  }
};
