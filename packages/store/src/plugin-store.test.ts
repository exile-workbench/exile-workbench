// @layer unit. S48 D-S48-4, R5: a plugin's own store, migrated by S5's runner as `plugin:<name>`, one transaction per file, over its own database only.
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { StoreLogger } from './deps.ts';
import { pluginStoreOver } from './plugin-store.ts';

const silent = (): StoreLogger => ({
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
});

const fixtureDir = (fixtureCase: string): string =>
  fileURLToPath(new URL(`../testing/fixtures/migrations/${fixtureCase}`, import.meta.url));

const place = (fixtureCase: string | null) => ({
  name: 'fixture-plugin',
  dataDir: 'unused-by-pluginStoreOver',
  migrations: fixtureCase === null ? null : fixtureDir(fixtureCase),
});

const deps = () => ({ nowMs: () => 5_000, logger: silent() });

const tableNames = (db: Database.Database): unknown[] =>
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all();

describe('the plugin store', () => {
  it('migrates its own file with module plugin:<name> and never opens a public store', () => {
    const db = new Database(':memory:');

    const result = pluginStoreOver(db, place('plugin-ok'), deps());

    expect(result.ok ? 'ok' : result.error).toBe('ok');
    const store = result.ok ? result.value : undefined;
    expect(store?.all('SELECT module, file FROM schema_migrations ORDER BY file', [])).toEqual([
      { module: 'plugin:fixture-plugin', file: '0001-items.sql' },
      { module: 'plugin:fixture-plugin', file: '0002-notes.sql' },
    ]);
    expect(tableNames(db)).toEqual([
      { name: 'fixture_items' },
      { name: 'fixture_notes' },
      { name: 'schema_migrations' },
    ]);
    // One database on the connection: the plugin's own, no public store attached.
    expect(store?.all('SELECT name FROM pragma_database_list', [])).toEqual([{ name: 'main' }]);

    store?.transaction(() => {
      store.run('INSERT INTO fixture_items (id, label) VALUES (?, ?)', [1, 'one']);
      store.run('INSERT INTO fixture_items (id, label) VALUES (?, ?)', [2, 'two']);
    });
    expect(() => {
      store?.transaction(() => {
        store.run('INSERT INTO fixture_items (id, label) VALUES (?, ?)', [3, 'three']);
        throw new Error('rolled back');
      });
    }).toThrow('rolled back');
    expect(store?.get('SELECT label FROM fixture_items WHERE id = ?', [2])).toEqual({
      label: 'two',
    });
    expect(store?.get('SELECT label FROM fixture_items WHERE id = ?', [3])).toBeUndefined();
    expect(store?.run('DELETE FROM fixture_items WHERE id = ?', [1]).changes).toBe(1);
    store?.close();
    expect(db.open).toBe(false);
  });

  it('a failed file leaves the earlier ones applied', () => {
    const db = new Database(':memory:');

    const failed = pluginStoreOver(db, place('plugin-broken'), deps());

    expect(failed.ok ? 'ok' : failed.error.code).toBe('store.open');
    expect(failed.ok ? '' : failed.error.detail).toContain('plugin:fixture-plugin/0002-broken.sql');
    expect(tableNames(db)).toEqual([{ name: 'fixture_items' }, { name: 'schema_migrations' }]);
    expect(db.prepare('SELECT module, file FROM schema_migrations').all()).toEqual([
      { module: 'plugin:fixture-plugin', file: '0001-items.sql' },
    ]);
    db.close();
  });

  it('a plugin with no migrations folder gets an empty store', () => {
    const db = new Database(':memory:');

    const result = pluginStoreOver(db, place(null), deps());

    expect(result.ok ? 'ok' : result.error).toBe('ok');
    expect(tableNames(db)).toEqual([{ name: 'schema_migrations' }]);
    db.close();
  });
});
