// @layer unit. S5 R3: the runner applies only the handed folders, files by name, each file with its schema_migrations row in one transaction.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '@exile-workbench/contracts';
import { readFixture } from '@exile-workbench/config/testing';
import type { StoreLogger } from './deps.ts';
import { applyMigrations, type MigrationDeps } from './migrations.ts';

const FIXTURES = 'packages/store/testing/fixtures/migrations';

const dirOf = (fixtureCase: string): string =>
  fileURLToPath(new URL(`../testing/fixtures/migrations/${fixtureCase}`, import.meta.url));

const sha256Of = (fixtureFile: string): string =>
  createHash('sha256')
    .update(readFixture(`${FIXTURES}/${fixtureFile}`), 'utf8')
    .digest('hex');

type Warned = { readonly obj: object; readonly msg: string };

const fakeDeps = (): { readonly deps: MigrationDeps; readonly warned: Warned[] } => {
  const state = { now: 1_000 };
  const warned: Warned[] = [];
  const logger: StoreLogger = {
    info: () => undefined,
    warn: (obj, msg) => {
      warned.push({ obj, msg });
    },
    error: () => undefined,
  };
  const deps: MigrationDeps = {
    nowMs: () => {
      state.now += 1;
      return state.now;
    },
    logger,
  };
  return { deps, warned };
};

type Row = {
  readonly module: string;
  readonly file: string;
  readonly sha256: string;
  readonly appliedAt: number;
  readonly tables: string;
};

const rowsOf = (db: Database.Database): Row[] =>
  db
    .prepare<[], Row>(
      'SELECT module, file, sha256, applied_at AS appliedAt, tables FROM schema_migrations ORDER BY applied_at',
    )
    .all();

const tableNames = (db: Database.Database): string[] =>
  db
    .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((row) => row.name);

const tablesOf = (row: Row | undefined): unknown => {
  const parsed = parseJson(row?.tables ?? '', z.array(z.string()), 'tables');
  return parsed.ok ? parsed.value : parsed.error;
};

describe('migration runner', () => {
  it('two handed folders apply in the handed order and file name order with module, file, sha256 and tables recorded, and a third folder on disk that is not handed is not applied', () => {
    const db = new Database(':memory:');
    const { deps } = fakeDeps();

    const applied = applyMigrations(
      db,
      [
        { module: 'alpha', dir: dirOf('ac6/alpha') },
        { module: 'beta', dir: dirOf('ac6/beta') },
      ],
      deps,
    );

    expect(applied.ok ? applied.value.map((m) => `${m.module}/${m.file}`) : applied.error).toEqual([
      'alpha/0001-alpha-items.sql',
      'alpha/0002-alpha-notes.sql',
      'beta/0001-beta-items.sql',
    ]);
    const rows = rowsOf(db);
    expect(rows.map((row) => [row.module, row.file, row.sha256])).toEqual([
      ['alpha', '0001-alpha-items.sql', sha256Of('ac6/alpha/0001-alpha-items.sql')],
      ['alpha', '0002-alpha-notes.sql', sha256Of('ac6/alpha/0002-alpha-notes.sql')],
      ['beta', '0001-beta-items.sql', sha256Of('ac6/beta/0001-beta-items.sql')],
    ]);
    expect(rows.map(tablesOf)).toEqual([['alpha_items'], ['alpha_notes'], ['beta_items']]);
    expect(tableNames(db)).not.toContain('gamma_items');

    const again = applyMigrations(
      db,
      [
        { module: 'alpha', dir: dirOf('ac6/alpha') },
        { module: 'beta', dir: dirOf('ac6/beta') },
      ],
      deps,
    );
    expect(again.ok ? again.value : again.error).toEqual([]);
    db.close();
  });

  it('a handed folder that cannot be read is store.open naming it', () => {
    const db = new Database(':memory:');
    const missing = dirOf('ac6/missing');

    const applied = applyMigrations(db, [{ module: 'lost', dir: missing }], fakeDeps().deps);

    expect(applied.ok ? 'ok' : applied.error.code).toBe('store.open');
    expect(applied.ok ? '' : applied.error.detail).toContain(missing);
    db.close();
  });

  it('a file that throws halfway leaves no table and no schema_migrations row and the next open applies it', () => {
    const db = new Database(':memory:');
    const { deps } = fakeDeps();
    const folders = [{ module: 'half', dir: dirOf('ac7/halfway') }];

    const failed = applyMigrations(db, folders, deps);

    expect(failed.ok ? 'ok' : failed.error.code).toBe('store.open');
    expect(failed.ok ? '' : failed.error.detail).toContain('half/0001-halfway.sql');
    expect(failed.ok ? '' : failed.error.detail).toContain('no such table: half_gate');
    expect(tableNames(db)).not.toContain('half_items');
    expect(rowsOf(db)).toEqual([]);

    db.exec('CREATE TABLE half_gate (id INTEGER PRIMARY KEY) STRICT');
    const next = applyMigrations(db, folders, deps);

    expect(next.ok ? next.value.map((m) => m.file) : next.error).toEqual(['0001-halfway.sql']);
    expect(tableNames(db)).toContain('half_items');
    expect(rowsOf(db).map(tablesOf)).toEqual([['half_items']]);
    db.close();
  });

  it('an applied file whose bytes changed is store.migration_edited naming module and file', () => {
    const db = new Database(':memory:');
    const { deps } = fakeDeps();
    const first = applyMigrations(db, [{ module: 'edited', dir: dirOf('ac8/v1') }], deps);
    expect(first.ok).toBe(true);

    const edited = applyMigrations(db, [{ module: 'edited', dir: dirOf('ac8/v2') }], deps);

    expect(edited.ok ? 'ok' : edited.error.code).toBe('store.migration_edited');
    expect(edited.ok ? '' : edited.error.detail).toContain('edited/0001-edited.sql');
    expect(rowsOf(db).map((row) => row.sha256)).toEqual([sha256Of('ac8/v1/0001-edited.sql')]);
    db.close();
  });

  it('an edited applied file in a later folder is store.migration_edited before a new file of an earlier folder is applied', () => {
    const db = new Database(':memory:');
    const { deps } = fakeDeps();
    const first = applyMigrations(db, [{ module: 'edited', dir: dirOf('ac8/v1') }], deps);
    expect(first.ok).toBe(true);

    const edited = applyMigrations(
      db,
      [
        { module: 'alpha', dir: dirOf('ac6/alpha') },
        { module: 'edited', dir: dirOf('ac8/v2') },
      ],
      deps,
    );

    expect(edited.ok ? 'ok' : edited.error.code).toBe('store.migration_edited');
    expect(tableNames(db)).not.toContain('alpha_items');
    expect(rowsOf(db).map((row) => `${row.module}/${row.file}`)).toEqual([
      'edited/0001-edited.sql',
    ]);
    db.close();
  });

  it('an applied row the code does not know is logged once and the open succeeds', () => {
    const db = new Database(':memory:');
    const { deps, warned } = fakeDeps();
    const first = applyMigrations(db, [{ module: 'alpha', dir: dirOf('ac6/alpha') }], deps);
    expect(first.ok).toBe(true);
    db.exec(
      "INSERT INTO schema_migrations VALUES ('retired', '0001-gone.sql', 'abc', 1, '[\"gone\"]')",
    );

    const applied = applyMigrations(db, [{ module: 'alpha', dir: dirOf('ac6/alpha') }], deps);

    expect(applied.ok ? applied.value : applied.error).toEqual([]);
    expect(warned).toHaveLength(1);
    expect(warned[0]?.obj).toEqual({ module: 'retired', file: '0001-gone.sql' });
    db.close();
  });
});
