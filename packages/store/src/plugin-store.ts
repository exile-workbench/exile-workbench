// The plugin store (S48 D-S48-4, R5): one plugin's own store.sqlite in its data folder, migrated by S5's runner as `plugin:<name>`, handed as four synchronous members.
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { Result } from '@exile-workbench/contracts';
import type { StoreLogger } from './deps.ts';
import type { StoreError } from './errors.ts';
import { applyMigrations } from './migrations.ts';

/** A value SQLite binds: what better-sqlite3 takes as a parameter. */
type PluginSqlValue = string | number | bigint | Uint8Array | null;

/** D-S48-4: what a plugin's context hands as `pluginStore`, over its own file only, synchronous as better-sqlite3 is. */
export type PluginStore = {
  readonly run: (
    sql: string,
    params: readonly PluginSqlValue[],
  ) => { readonly changes: number; readonly lastInsertRowid: number | bigint };
  /** The first row, undefined with none. */
  readonly get: (sql: string, params: readonly PluginSqlValue[]) => unknown;
  readonly all: (sql: string, params: readonly PluginSqlValue[]) => readonly unknown[];
  /** Runs `fn` in one transaction: a throw rolls every write of it back and rethrows. */
  readonly transaction: <T>(fn: () => T) => T;
};

/** The store and the close the daemon calls at the plugin's stop. */
export type OpenedPluginStore = PluginStore & { readonly close: () => void };

export type PluginStorePlace = {
  readonly name: string;
  /** `<dataDir>\plugin-data\<name>\`, already made by the loader. */
  readonly dataDir: string;
  /** The manifest's `migrations` folder inside the plugin's code folder, null when it names none. */
  readonly migrations: string | null;
};

export type PluginStoreDeps = { readonly nowMs: () => number; readonly logger: StoreLogger };

/** The file name inside a plugin's data folder. */
export const PLUGIN_STORE_FILE = 'store.sqlite';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const openFailed = (detail: string): Result<never, StoreError> => ({
  ok: false,
  error: { code: 'store.open', detail },
});

const membersOf = (db: Database.Database): OpenedPluginStore => ({
  run: (sql, params) => {
    const { changes, lastInsertRowid } = db.prepare(sql).run(...params);
    return { changes, lastInsertRowid };
  },
  get: (sql, params) => db.prepare(sql).get(...params),
  all: (sql, params) => db.prepare(sql).all(...params),
  transaction: (fn) => db.transaction(fn)(),
  close: () => {
    db.close();
  },
});

/**
 * Applies the plugin's migration folder to `db` with module `plugin:<name>` (S5 R3: one transaction per file, so a
 * failed file leaves the earlier ones applied) and hands the members over `db` alone. On a failure `db` stays the
 * caller's to close.
 */
export const pluginStoreOver = (
  db: Database.Database,
  place: PluginStorePlace,
  deps: PluginStoreDeps,
): Result<OpenedPluginStore, StoreError> => {
  const folders =
    place.migrations === null ? [] : [{ module: `plugin:${place.name}`, dir: place.migrations }];
  const migrated = applyMigrations(db, folders, deps);
  return migrated.ok ? { ok: true, value: membersOf(db) } : migrated;
};

/** Opens `<dataDir>\store.sqlite` with the public store's pragmas, then `pluginStoreOver`. Never opens another file. */
export const openPluginStore = (
  place: PluginStorePlace,
  deps: PluginStoreDeps,
): Result<OpenedPluginStore, StoreError> => {
  let db: Database.Database | undefined;
  try {
    db = new Database(join(place.dataDir, PLUGIN_STORE_FILE));
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('trusted_schema = OFF');
    const store = pluginStoreOver(db, place, deps);
    if (!store.ok) {
      db.close();
    }
    return store;
  } catch (error) {
    db?.close();
    return openFailed(`plugin ${place.name} store: ${messageOf(error)}`);
  }
};
