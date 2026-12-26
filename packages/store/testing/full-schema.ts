// The full-schema helper (S9 R32): every MODULE_TABLES module's migration folder, so a test sees the whole schema.
// eslint-disable-next-line no-restricted-imports -- the helper fails closed on a module whose migration folder is missing (S9 R32)
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';
import { storeMigrationFolder } from '../src/codegen-schema.ts';
import { MODULE_TABLES } from '../src/generated/module-tables.ts';
import type { MigrationFolder } from '../src/migrations.ts';
import { migratedMemoryDb } from './migrated-db.ts';

const moduleFolder = (module: string): MigrationFolder => {
  const dir = fileURLToPath(
    new URL(`../../../apps/daemon/src/modules/${module}/migrations`, import.meta.url),
  );
  if (!existsSync(dir)) {
    throw new Error(`fullSchemaFolders: module ${module} has no migration folder at ${dir}`);
  }
  return { module, dir };
};

/** The store folder first, then each other MODULE_TABLES module's daemon folder, in key order. */
export const fullSchemaFolders = (): readonly MigrationFolder[] => [
  storeMigrationFolder,
  ...Object.keys(MODULE_TABLES)
    .filter((module) => module !== 'store')
    .map(moduleFolder),
];

/** A fresh in-memory database migrated with every module's folders. */
export const fullSchemaDb = (): Database.Database => migratedMemoryDb(fullSchemaFolders());
