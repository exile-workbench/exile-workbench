// The old table map (S11 data, R7; S36 data): each table's key, time column, read mode, image column and SQLite target, in export order; one map for both games' databases, PoE1 adding the stash targets.
import type { Game } from '@exile-workbench/contracts';

/** One old table's row of the spec's data table. */
export type TableSpec = {
  readonly table: string;
  readonly key: readonly string[];
  readonly time: string | null;
  readonly mode: 'append' | 'full';
  readonly png: string | null;
  /** S11's target, PoE2's; PoE1's is targetFor's. */
  readonly target: Target | null;
};

/** A SQLite target of an old table (S11 R11-R15, S36 R7, R8). */
export type Target =
  | 'price_checks'
  | 'listing_snapshots'
  | 'my_listings'
  | 'merchant_sales'
  | 'stash_tabs'
  | 'stash_snapshots';

type Extra = Partial<Pick<TableSpec, 'target' | 'png'>>;

const append = (table: string, time: string, extra: Extra = {}): TableSpec => ({
  table,
  key: ['id'],
  time,
  mode: 'append',
  png: extra.png ?? null,
  target: extra.target ?? null,
});

const full = (
  table: string,
  shape: { readonly key: readonly string[]; readonly time: string | null },
  extra: Extra = {},
): TableSpec => ({
  table,
  key: shape.key,
  time: shape.time,
  mode: 'full',
  png: extra.png ?? null,
  target: extra.target ?? null,
});

/** Export order: my_listings before merchant_sales, so the own keys are read before the sales they stamp (R15). */
export const TABLE_MAP: readonly TableSpec[] = Object.freeze([
  append('agent_price_items', 'created_at', { target: 'price_checks' }),
  append('listing_snapshots', 'ts', { target: 'listing_snapshots' }),
  full(
    'my_listings',
    { key: ['league', 'listing_id'], time: 'last_seen' },
    { target: 'my_listings' },
  ),
  append('merchant_sales', 'first_seen', { target: 'merchant_sales' }),
  append('price_checks', 'ts'),
  append('suggest_steps', 'ts'),
  append('poeninja_snapshots', 'ts'),
  append('exchange_snapshots', 'ts'),
  append('my_listing_reprices', 'observed_at'),
  append('agent_searches', 'created_at'),
  append('agent_ninja_prices', 'created_at'),
  append('agent_characters', 'created_at'),
  append('agent_item_filters', 'created_at'),
  append('job_runs', 'started_at'),
  append('voyage_captures', 'ts', { png: 'png' }),
  append('voyage_state', 'ts'),
  append('build_gear_prices', 'priced_at'),
  full('vision_samples', { key: ['id'], time: 'ts' }, { png: 'png' }),
  full('liquidity_samples', { key: ['id'], time: 'ts' }),
  full('item_scans', { key: ['id'], time: 'ts' }),
  full('mod_liquidity', { key: ['league', 'category', 'stat_id'], time: 'updated_at' }),
  full('comparables', { key: ['league', 'listing_id'], time: 'last_seen' }),
  full('price_check_comparables', { key: ['check_id', 'league', 'listing_id'], time: null }),
  full('rates', { key: ['ts', 'league', 'currency'], time: 'ts' }),
  full('meta', { key: ['key'], time: null }),
  full('item_versions', { key: ['item_uid', 'model_version'], time: 'derived_at' }),
  full('item_mods', { key: ['item_uid', 'model_version', 'mod_ord'], time: null }),
  full('item_mod_stats', { key: ['item_uid', 'model_version', 'mod_ord', 'stat_ord'], time: null }),
  full('stash_tabs', { key: ['id'], time: 'last_seen_ms' }),
  full('stash_snapshots', { key: ['id'], time: 'taken_at_ms' }),
  full('stash_snapshot_items', { key: ['snapshot_id', 'tab_id', 'item_id'], time: null }),
  full('build_snapshots', { key: ['id'], time: 'started_at' }),
  full('build_characters', { key: ['id'], time: 'last_seen_at' }),
  full('build_sightings', { key: ['snapshot_id', 'character_id'], time: 'seen_at' }),
  full('build_items', { key: ['character_id', 'ord'], time: null }),
]);

/** DbUp's journal of the old scripts (old: Store/Pg/PgMigrator.cs:24), not archive data. */
export const SKIPPED_TABLES: readonly string[] = Object.freeze(['schemaversions']);

/** S36 data: the targets a PoE1 run adds; every other table keeps S11's. */
const POE1_TARGETS: Readonly<Record<string, Target>> = Object.freeze({
  stash_tabs: 'stash_tabs',
  stash_snapshots: 'stash_snapshots',
});

/** The SQLite target of one table for the run's game. */
export const targetFor = (spec: TableSpec, game: Game): Target | null =>
  game === 'poe1' ? (POE1_TARGETS[spec.table] ?? spec.target) : spec.target;

/** S36 R8: a stash_snapshots page holds at most this many snapshots, its items read with it. */
export const STASH_PAGE_SNAPSHOTS = 20;
