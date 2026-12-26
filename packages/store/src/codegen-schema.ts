// The codegen schema file (S5 R5): the gen script migrates a temp file database here, because only the store opens SQLite.
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { parseJson, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { StoreLogger } from './deps.ts';
import type { StoreError } from './errors.ts';
import { applyMigrations, type MigrationFolder } from './migrations.ts';

/** The store's own migration folder, always first in the handed list. */
export const storeMigrationFolder: MigrationFolder = {
  module: 'store',
  dir: fileURLToPath(new URL('../migrations', import.meta.url)),
} as const;

const silentLogger: StoreLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const;

type TablesRow = { readonly module: string; readonly file: string; readonly tables: string };

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const fail = (detail: string): Result<never, StoreError> => ({
  ok: false,
  error: { code: 'store.open', detail },
});

const TablesSchema = z.array(z.string());

const tablesOf = (row: TablesRow): Result<string[], StoreError> => {
  const parsed = parseJson(row.tables, TablesSchema, 'schema_migrations.tables');
  return parsed.ok
    ? parsed
    : fail(`schema_migrations.tables of ${row.module}/${row.file} is not a JSON string array`);
};

const moduleTables = (
  db: Database.Database,
  folders: readonly MigrationFolder[],
): Result<Record<string, string[]>, StoreError> => {
  const byModule: Record<string, string[]> = {};
  // Every handed module gets a key, a module whose files add no table maps to [].
  for (const folder of folders) {
    byModule[folder.module] = [];
  }
  const rows = db
    .prepare<[], TablesRow>('SELECT module, file, tables FROM schema_migrations')
    .all();
  for (const row of rows) {
    const tables = tablesOf(row);
    if (!tables.ok) {
      return tables;
    }
    byModule[row.module] = [...(byModule[row.module] ?? []), ...tables.value];
  }
  for (const module of Object.keys(byModule)) {
    byModule[module] = [...(byModule[module] ?? [])].sort(byCodeUnit);
  }
  return { ok: true, value: byModule };
};

/** Migrates a new file database at `path` from the handed folders and returns module -> its tables, sorted. */
export const buildSchemaFile = (
  path: string,
  folders: readonly MigrationFolder[],
  nowMs: () => number,
): Result<Record<string, string[]>, StoreError> => {
  let db: Database.Database;
  try {
    db = new Database(path);
  } catch (error) {
    return fail(`schema database ${path}: ${messageOf(error)}`);
  }
  try {
    const applied = applyMigrations(db, folders, { nowMs, logger: silentLogger });
    if (!applied.ok) {
      return applied;
    }
    return moduleTables(db, folders);
  } finally {
    db.close();
  }
};
