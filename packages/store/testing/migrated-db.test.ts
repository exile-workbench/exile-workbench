// @layer module. S5 R4: every migration folder on main passes the lint and gives STRICT tables with a primary key, the declared indexes and no UNIQUE, CHECK or FOREIGN KEY.
// eslint-disable-next-line no-restricted-imports -- the test lists the module migration folders on disk, so a new one goes red here
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lintMigrations } from '../src/migration-lint.ts';
import type { MigrationFolder } from '../src/migrations.ts';
import { M1_FOLDERS, migratedMemoryDb } from './migrated-db.ts';

type TableListRow = { name: string; type: string; strict: number };
type TableInfoRow = { name: string; pk: number };
type IndexListRow = { name: string; unique: number; origin: string };
type ForeignKeyRow = { table: string };

const MODULES_DIR = fileURLToPath(new URL('../../../apps/daemon/src/modules/', import.meta.url));
const moduleFolder = (module: string): MigrationFolder => ({
  module,
  dir: fileURLToPath(
    new URL(`../../../apps/daemon/src/modules/${module}/migrations`, import.meta.url),
  ),
});

/** Every migration folder on main in the daemon's apply order (`apps/daemon/src/migration-folders.ts`): M1 first, then ninja, liquidity, jobs, shop-watch, market-watch, sales-watch, scanner, stash, agent and builds. */
const ALL_FOLDERS: readonly MigrationFolder[] = [
  ...M1_FOLDERS,
  moduleFolder('ninja'),
  moduleFolder('liquidity'),
  moduleFolder('jobs'),
  moduleFolder('shop-watch'),
  moduleFolder('market-watch'),
  moduleFolder('sales-watch'),
  moduleFolder('scanner'),
  moduleFolder('stash'),
  moduleFolder('agent'),
  moduleFolder('builds'),
] as const;

const DECLARED_INDEXES: Readonly<Record<string, readonly string[]>> = {
  schema_migrations: [],
  meta: [],
  price_checks: [
    'price_checks_league_item_hash_ts_idx',
    'price_checks_league_rung0_hash_ts_idx',
    'price_checks_run_id_idx',
  ],
  listing_snapshots: [
    'listing_snapshots_league_base_type_ts_idx',
    'listing_snapshots_league_listing_id_ts_idx',
    'listing_snapshots_league_query_id_idx',
  ],
  ninja_passes: ['ninja_passes_league_ts_id_idx'],
  job_runs: ['job_runs_job_id'],
  job_state: [],
  my_listings: ['my_listings_league_account_gone'],
  my_listing_asks: ['my_listing_asks_league_listing_id_at'],
  shop_polls: ['shop_polls_baseline', 'shop_polls_league_account_id', 'shop_polls_observed'],
  mod_liquidity: [],
  liquidity_samples: ['liquidity_samples_gen_key_accepted_id_idx'],
  liquidity_runs: ['liquidity_runs_gen_check_id_idx'],
  market_watch_deferrals: [],
  market_watch_runs: ['market_watch_runs_league_listing_check_idx'],
  market_vanishes: ['market_vanishes_league_listing_mod_idx'],
  merchant_sales: ['merchant_sales_league_sold'],
  sold_stamps: [],
  scan_runs: ['scan_runs_league_query_id_scanned_at_ms_idx'],
  scan_vanishes: ['scan_vanishes_league_listing_id_idx', 'scan_vanishes_league_vanished_at_ms_idx'],
  stash_tabs: [],
  stash_snapshots: ['stash_snapshots_league_taken_idx'],
  stash_snapshot_items: [],
  stash_item_prunes: [],
  agent_searches: [
    'agent_searches_league_query_hash_ts_idx',
    'agent_searches_league_shape_hash_ts_idx',
  ],
  agent_characters: ['agent_characters_account_name_ts_idx'],
  build_runs: [],
  build_characters: ['build_characters_league_account_name_last_seen_at_idx'],
  build_sightings: [],
} as const;

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

describe('migrated db', () => {
  it('the folder list names every module migration folder on disk', () => {
    const onDisk = readdirSync(MODULES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(moduleFolder(entry.name).dir))
      .map((entry) => entry.name)
      .toSorted(byCodeUnit);
    const listed = ALL_FOLDERS.filter((folder) => folder.module !== 'store')
      .map((folder) => folder.module)
      .toSorted(byCodeUnit);
    expect(listed).toEqual(onDisk);
  });

  it('every migration folder passes the lint, applies in order and gives STRICT tables with a primary key, the declared indexes and no UNIQUE, CHECK or FOREIGN KEY', () => {
    expect(lintMigrations(ALL_FOLDERS)).toEqual({ exitCode: 0, findings: [] });

    const db = migratedMemoryDb(ALL_FOLDERS);
    const applied = db
      .prepare<[], { module: string; file: string }>(
        'SELECT module, file FROM schema_migrations ORDER BY rowid',
      )
      .all();
    expect(applied).toEqual([
      { module: 'store', file: '0001-meta.sql' },
      { module: 'store', file: '0002-keep-watch-defaults.sql' },
      { module: 'price', file: '0001-price-checks.sql' },
      { module: 'price', file: '0002-price-checks-cache-key.sql' },
      { module: 'trade', file: '0001-listing-snapshots.sql' },
      { module: 'ninja', file: '0001-ninja-passes.sql' },
      { module: 'liquidity', file: '0001-liquidity.sql' },
      { module: 'jobs', file: '0001-job-runs.sql' },
      { module: 'jobs', file: '0002-job-state.sql' },
      { module: 'shop-watch', file: '0001-my-listings.sql' },
      { module: 'shop-watch', file: '0002-my-listing-asks.sql' },
      { module: 'shop-watch', file: '0003-shop-polls.sql' },
      { module: 'market-watch', file: '0001-market-watch-deferrals.sql' },
      { module: 'market-watch', file: '0002-market-watch-runs.sql' },
      { module: 'market-watch', file: '0003-market-vanishes.sql' },
      { module: 'sales-watch', file: '0001-merchant-sales.sql' },
      { module: 'sales-watch', file: '0002-sold-stamps.sql' },
      { module: 'scanner', file: '0001-scan-runs.sql' },
      { module: 'scanner', file: '0002-scan-vanishes.sql' },
      { module: 'stash', file: '0001-stash-tabs.sql' },
      { module: 'stash', file: '0002-stash-snapshots.sql' },
      { module: 'stash', file: '0003-stash-snapshot-items.sql' },
      { module: 'stash', file: '0004-stash-item-prunes.sql' },
      { module: 'stash', file: '0005-stash-snapshot-counts.sql' },
      { module: 'agent', file: '0001-agent-searches.sql' },
      { module: 'agent', file: '0002-agent-characters.sql' },
      { module: 'builds', file: '0001-builds.sql' },
    ]);

    const tables = db
      .prepare<[], TableListRow>(
        "SELECT name, type, strict FROM pragma_table_list WHERE schema = 'main'",
      )
      .all()
      .filter((row) => row.type === 'table' && !row.name.startsWith('sqlite_'));
    expect(tables.map((row) => row.name).toSorted(byCodeUnit)).toEqual([
      'agent_characters',
      'agent_searches',
      'build_characters',
      'build_runs',
      'build_sightings',
      'job_runs',
      'job_state',
      'liquidity_runs',
      'liquidity_samples',
      'listing_snapshots',
      'market_vanishes',
      'market_watch_deferrals',
      'market_watch_runs',
      'merchant_sales',
      'meta',
      'mod_liquidity',
      'my_listing_asks',
      'my_listings',
      'ninja_passes',
      'price_checks',
      'scan_runs',
      'scan_vanishes',
      'schema_migrations',
      'shop_polls',
      'sold_stamps',
      'stash_item_prunes',
      'stash_snapshot_items',
      'stash_snapshots',
      'stash_tabs',
    ]);
    for (const table of tables) {
      expect(table.strict, `${table.name} STRICT`).toBe(1);
      const columns = db
        .prepare<[string], TableInfoRow>('SELECT name, pk FROM pragma_table_info(?)')
        .all(table.name);
      expect(
        columns.some((column) => column.pk > 0),
        `${table.name} primary key`,
      ).toBe(true);
      const foreignKeys = db
        .prepare<[string], ForeignKeyRow>('SELECT "table" FROM pragma_foreign_key_list(?)')
        .all(table.name);
      expect(foreignKeys, `${table.name} foreign keys`).toEqual([]);
      const indexes = db
        .prepare<[string], IndexListRow>('SELECT name, "unique", origin FROM pragma_index_list(?)')
        .all(table.name);
      const uniqueBeyondPk = indexes.filter((index) => index.unique === 1 && index.origin !== 'pk');
      expect(uniqueBeyondPk, `${table.name} UNIQUE beyond the primary key`).toEqual([]);
      const created = indexes.filter((index) => index.origin === 'c').map((index) => index.name);
      expect(created.toSorted(byCodeUnit), `${table.name} indexes`).toEqual(
        DECLARED_INDEXES[table.name],
      );
    }

    const schemaSql = db
      .prepare<[], { sql: string | null }>('SELECT sql FROM sqlite_master')
      .all()
      .map((row) => row.sql ?? '')
      .join('\n');
    expect(schemaSql).not.toMatch(/\bCHECK\b/i);
    expect(schemaSql).not.toMatch(/\bUNIQUE\b/i);
    expect(schemaSql).not.toMatch(/\bREFERENCES\b|\bFOREIGN\s+KEY\b/i);
    db.close();
  });
});
