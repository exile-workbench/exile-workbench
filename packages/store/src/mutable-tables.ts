// The mutable-table list (S9 R1, R3): every table a statement may UPDATE or DELETE from, and the store folder of each module.
import type { MODULE_TABLES } from './generated/module-tables.ts';

/** One table that may change: its settable columns (`'empty'` = the literal `''`) and whether rows may be deleted. */
export type MutableTable = {
  readonly table: string;
  readonly set: readonly { readonly column: string; readonly value: 'any' | 'null' | 'empty' }[];
  readonly delete: boolean;
  readonly why: string;
};

/** S9 R1: every table without an entry is append-only. A later spec adds its entry beside its first writer. */
export const MUTABLE_TABLES: readonly MutableTable[] = [
  {
    table: 'meta',
    set: [
      { column: 'value', value: 'any' },
      { column: 'updated_at', value: 'any' },
    ],
    delete: false,
    why: 'meta.put is an upsert: INSERT ... ON CONFLICT ("key") DO UPDATE SET value, updated_at (S5 R27)',
  },
  {
    table: 'job_state',
    set: [
      { column: 'value', value: 'any' },
      { column: 'updated_at', value: 'any' },
    ],
    delete: false,
    why: 'durable job state (ADR-0003:58-59)',
  },
  {
    table: 'my_listings',
    set: [
      { column: 'last_seen_ms', value: 'any' },
      { column: 'gone_at_ms', value: 'any' },
      { column: 'gone_kind', value: 'any' },
      { column: 'gone_poll_id', value: 'any' },
    ],
    delete: false,
    why: 'own shop stock: last sighting and the gone stamp (X49, X66)',
  },
  {
    table: 'ninja_passes',
    set: [{ column: 'payload', value: 'empty' }],
    delete: false,
    why: 'X56 cold move: payloads past the newest 7 of a league, every body is an archive line',
  },
  {
    table: 'mod_liquidity',
    set: [
      { column: 'drop_ratio_ewma', value: 'any' },
      { column: 'samples', value: 'any' },
      { column: 'updated_at', value: 'any' },
    ],
    delete: true,
    why: 'a cache over liquidity_samples, replaced whole by the rebuild (S13 R1, R16)',
  },
  {
    table: 'market_watch_deferrals',
    set: [
      { column: 'misses', value: 'any' },
      { column: 'deferred_until', value: 'any' },
      { column: 'reason', value: 'any' },
      { column: 'updated_at', value: 'any' },
    ],
    delete: false,
    why: 'the market-watch deferral, no failure keeps a listing at the head (S12b R7, X49)',
  },
  {
    table: 'stash_tabs',
    set: [
      { column: 'name', value: 'any' },
      { column: 'type', value: 'any' },
      { column: 'tab_index', value: 'any' },
      { column: 'colour', value: 'any' },
      { column: 'tracked', value: 'any' },
      { column: 'last_seen_at_ms', value: 'any' },
    ],
    delete: false,
    why: 'a tab GGG lists again, and the tracked choice of the user (S29 R9, R15)',
  },
  {
    table: 'stash_snapshots',
    set: [
      { column: 'complete', value: 'any' },
      { column: 'total_chaos', value: 'any' },
      { column: 'divine_chaos', value: 'any' },
      { column: 'pass_at_ms', value: 'any' },
      { column: 'tabs_walked', value: 'any' },
      { column: 'error', value: 'any' },
      { column: 'closed_at_ms', value: 'any' },
      { column: 'priced_items', value: 'any' },
      { column: 'total_items', value: 'any' },
    ],
    delete: false,
    why: 'the close of a walk, written once while closed_at_ms is NULL (S29 R10)',
  },
  {
    table: 'stash_snapshot_items',
    set: [],
    delete: true,
    why: 'items past 7 days, the last complete walk of each day kept (S29 R16)',
  },
  {
    table: 'build_runs',
    set: [
      { column: 'league', value: 'any' },
      { column: 'version', value: 'any' },
      { column: 'started_at', value: 'any' },
      { column: 'ended_at', value: 'any' },
      { column: 'ok', value: 'any' },
      { column: 'error', value: 'any' },
      { column: 'characters', value: 'any' },
      { column: 'source', value: 'any' },
    ],
    delete: false,
    why: 'daemon --rebuild builds upserts by old id, the newest export line wins (S35 R12)',
  },
  {
    table: 'build_characters',
    set: [
      { column: 'league', value: 'any' },
      { column: 'account', value: 'any' },
      { column: 'name', value: 'any' },
      { column: 'class', value: 'any' },
      { column: 'main_skill', value: 'any' },
      { column: 'level', value: 'any' },
      { column: 'item_set_hash', value: 'any' },
      { column: 'payload', value: 'any' },
      { column: 'first_seen_at', value: 'any' },
      { column: 'last_seen_at', value: 'any' },
      { column: 'last_run_id', value: 'any' },
    ],
    delete: false,
    why: 'daemon --rebuild builds upserts by old id, the newest export line wins (S35 R12)',
  },
  {
    table: 'build_sightings',
    set: [{ column: 'seen_at', value: 'any' }],
    delete: false,
    why: 'daemon --rebuild builds upserts by (run_id, character_id) (S35 R12)',
  },
] as const;

/** S9 R3: store folder -> the module owning its tables. Each later folder is added beside its entry. */
export const STORE_FOLDER_MODULES: Readonly<Record<string, keyof typeof MODULE_TABLES>> = {
  meta: 'store',
  pricing: 'price',
  trade: 'trade',
  ninja: 'ninja',
  liquidity: 'liquidity',
  jobs: 'jobs',
  'shop-watch': 'shop-watch',
  'market-watch': 'market-watch',
  stash: 'stash',
  scanner: 'scanner',
  agent: 'agent',
  builds: 'builds',
} as const;
