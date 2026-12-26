// The export-pg tests' schema (S11 R10, D-S11-X1): every module's folders, S12c's sales-watch from the daemon's own folder.
import type Database from 'better-sqlite3';
import type { MigrationFolder } from '../src/migrations.ts';
import { fullSchemaFolders } from './full-schema.ts';
import { migratedMemoryDb } from './migrated-db.ts';

/** The full schema, sales-watch included now that S12c is on main (D-S11-X1: the fixture copy is gone). */
export const exportPgFolders = (): readonly MigrationFolder[] => fullSchemaFolders();

/** A fresh in-memory database of exportPgFolders(). */
export const exportPgDb = (): Database.Database => migratedMemoryDb(exportPgFolders());
