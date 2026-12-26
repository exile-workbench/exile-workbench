// The migration runner (S5 R3): handed folders only, files by name, each file with its schema_migrations row in one transaction.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- packages have no fs adapter: the runner reads the handed migration folders here only (S5 R3)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { StoreLogger } from './deps.ts';
import type { StoreError } from './errors.ts';

export type MigrationFolder = { readonly module: string; readonly dir: string };

const SCHEMA_MIGRATIONS = `CREATE TABLE IF NOT EXISTS schema_migrations (
  module TEXT NOT NULL,
  file TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  tables TEXT NOT NULL,
  PRIMARY KEY (module, file)
) STRICT`;

export type MigrationDeps = { readonly nowMs: () => number; readonly logger: StoreLogger };

/** One file applied by this call, as recorded in schema_migrations. */
export type AppliedMigration = {
  readonly module: string;
  readonly file: string;
  readonly sha256: string;
  readonly appliedAt: number;
  readonly tables: readonly string[];
};

type MigrationFile = {
  readonly module: string;
  readonly file: string;
  readonly bytes: Buffer;
  readonly sha256: string;
};

type AppliedRow = { readonly module: string; readonly file: string; readonly sha256: string };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const fail = (code: StoreError['code'], detail: string): Result<never, StoreError> => ({
  ok: false,
  error: { code, detail },
});

const keyOf = (module: string, file: string): string => `${module}/${file}`;

// Plain code-unit order: the same on every machine and locale.
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

// Only the handed folder itself, no recursion: a folder on disk that is not handed is never read.
const readFolder = (folder: MigrationFolder): Result<MigrationFile[], StoreError> => {
  try {
    const names = readdirSync(folder.dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
      .map((entry) => entry.name)
      .sort(byCodeUnit);
    const files = names.map((file) => {
      const bytes = readFileSync(join(folder.dir, file));
      return {
        module: folder.module,
        file,
        bytes,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      };
    });
    return { ok: true, value: files };
  } catch (error) {
    return fail(
      'store.open',
      `migration folder ${folder.dir} (module ${folder.module}): ${messageOf(error)}`,
    );
  }
};

const tableSet = (db: Database.Database): Set<string> =>
  new Set(
    db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name),
  );

const applyFile = (
  db: Database.Database,
  migration: MigrationFile,
  deps: MigrationDeps,
): Result<AppliedMigration, StoreError> => {
  const insert = db.prepare(
    'INSERT INTO schema_migrations (module, file, sha256, applied_at, tables) VALUES (?, ?, ?, ?, ?)',
  );
  const run = db.transaction((): AppliedMigration => {
    const before = tableSet(db);
    db.exec(migration.bytes.toString('utf8'));
    const tables = [...tableSet(db)].filter((name) => !before.has(name)).sort(byCodeUnit);
    const { module, file, sha256 } = migration;
    const appliedAt = deps.nowMs();
    insert.run(module, file, sha256, appliedAt, JSON.stringify(tables));
    return { module, file, sha256, appliedAt, tables };
  });
  try {
    return { ok: true, value: run() };
  } catch (error) {
    return fail(
      'store.open',
      `migration ${keyOf(migration.module, migration.file)} failed and was rolled back: ${messageOf(error)}`,
    );
  }
};

const readAll = (folders: readonly MigrationFolder[]): Result<MigrationFile[], StoreError> => {
  const all: MigrationFile[] = [];
  for (const folder of folders) {
    const files = readFolder(folder);
    if (!files.ok) {
      return files;
    }
    all.push(...files.value);
  }
  return { ok: true, value: all };
};

/** Applies the handed folders in order (S5 R3). Returns the files this call applied, in order. */
export const applyMigrations = (
  db: Database.Database,
  folders: readonly MigrationFolder[],
  deps: MigrationDeps,
): Result<AppliedMigration[], StoreError> => {
  const files = readAll(folders);
  if (!files.ok) {
    return files;
  }
  db.exec(SCHEMA_MIGRATIONS);
  const rows = db
    .prepare<[], AppliedRow>('SELECT module, file, sha256 FROM schema_migrations')
    .all();
  const applied = new Map(rows.map((row) => [keyOf(row.module, row.file), row.sha256]));
  const known = new Set(files.value.map((migration) => keyOf(migration.module, migration.file)));
  for (const row of rows) {
    if (!known.has(keyOf(row.module, row.file))) {
      deps.logger.warn(
        { module: row.module, file: row.file },
        'schema_migrations holds a row no handed folder knows',
      );
    }
  }
  // Every recorded sha256 of every handed folder is compared before the first file is applied.
  const edited = files.value.find((migration) => {
    const recorded = applied.get(keyOf(migration.module, migration.file));
    return recorded !== undefined && recorded !== migration.sha256;
  });
  if (edited !== undefined) {
    return fail(
      'store.migration_edited',
      `migration ${keyOf(edited.module, edited.file)} changed after it was applied`,
    );
  }
  const done: AppliedMigration[] = [];
  for (const migration of files.value) {
    if (applied.has(keyOf(migration.module, migration.file))) {
      continue;
    }
    const result = applyFile(db, migration, deps);
    if (!result.ok) {
      return result;
    }
    done.push(result.value);
  }
  return { ok: true, value: done };
};
