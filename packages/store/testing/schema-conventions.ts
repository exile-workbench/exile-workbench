// TS-DATA-10: the instant-named columns (`_at`, `_at_ms`) of a migrated schema and the ones whose type is not INTEGER.
import type Database from 'better-sqlite3';

export type Column = { readonly table: string; readonly name: string; readonly type: string };

export const INSTANT: RegExp = /_at(?:_ms)?$/u;

/** Every column of every table of `db` with its declared type. */
export const columnsOf = (db: Database.Database): readonly Column[] =>
  db
    .prepare<[], Column>(
      `SELECT t.name AS "table", c.name AS name, c.type AS type
         FROM pragma_table_list AS t, pragma_table_info(t.name) AS c
        WHERE t.schema = 'main' AND t.type = 'table' AND t.name NOT LIKE 'sqlite_%'`,
    )
    .all();

/** TS-DATA-10: the instant-named columns whose type is not INTEGER. */
export const instantViolations = (columns: readonly Column[]): readonly string[] =>
  columns
    .filter((column) => INSTANT.test(column.name) && column.type.toUpperCase() !== 'INTEGER')
    .map(
      (column) =>
        `TS-DATA-10: ${column.table}.${column.name} is ${column.type === '' ? 'untyped' : column.type}. Fix: an INTEGER of UTC epoch milliseconds`,
    );
