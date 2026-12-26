// The export-pg verification reads (S11 R10, R19, D-S11P-2): the applied migrations, the exported checks, the present keys and the listing files, on the main-thread read connection.
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { Result } from '@exile-workbench/contracts';
import type { ArchiveFs } from '../archive/port.ts';
import type { StoreClocks } from '../deps.ts';
import type { StoreReadError } from '../errors.ts';
import type { Reads } from '../read-worker/types.ts';
import { countsByFile } from '../rebuild/counts.ts';
import { verifyReads } from '../rebuild/verify.ts';
import { listingSnapshotsDeriver } from '../trade/deriver.ts';
import type { JsonValue } from './types.ts';

type Migration = { readonly module: string; readonly file: string };

/** R10: the six files the targets need, applied by the daemon at this build. */
export const REQUIRED_MIGRATIONS: readonly Migration[] = Object.freeze([
  { module: 'price', file: '0001-price-checks.sql' },
  { module: 'price', file: '0002-price-checks-cache-key.sql' },
  { module: 'trade', file: '0001-listing-snapshots.sql' },
  { module: 'shop-watch', file: '0001-my-listings.sql' },
  { module: 'sales-watch', file: '0001-merchant-sales.sql' },
  { module: 'sales-watch', file: '0002-sold-stamps.sql' },
]);

export type KeyTable = 'my_listings' | 'merchant_sales' | 'sold_stamps' | 'stash_tabs';

/** Each key table's key columns, in the order the tool's key arrays hold them. */
const KEY_COLUMNS: Readonly<Record<KeyTable, readonly string[]>> = Object.freeze({
  my_listings: ['league', 'listing_id'],
  merchant_sales: ['league', 'listing_id', 'sold_at'],
  sold_stamps: ['league', 'listing_id', 'sold_at'],
  stash_tabs: ['league', 'id'],
});

const KEYS_PER_READ = 500;
// R19: the tool runs alone with the daemon stopped, so every day file is judged, the open one too.
// Date.UTC(9999, 0, 1).
const FAR_FUTURE_MS = 253_370_764_800_000;
const EXPORT_FILES = 'export-pg/listing_snapshots/';

const failed = (what: string, error: unknown): { ok: false; error: StoreReadError } => ({
  ok: false,
  error: {
    code: 'store.read',
    detail: `${what}: ${error instanceof Error ? error.message : String(error)}`,
  },
});

const MigrationRowsSchema = z.array(z.object({ module: z.string(), file: z.string() }));

/** R10: every (module, file) of schema_migrations. */
export const appliedMigrations = (
  readDb: Database.Database,
): Result<readonly Migration[], StoreReadError> => {
  try {
    return {
      ok: true,
      value: MigrationRowsSchema.parse(
        readDb.prepare('SELECT module, file FROM schema_migrations ORDER BY module, file').all(),
      ),
    };
  } catch (error) {
    return failed('schema_migrations', error);
  }
};

/** R10: the required files `applied` lacks, as `<module>/<file>`. */
export const missingTargets = (applied: readonly Migration[]): readonly string[] =>
  REQUIRED_MIGRATIONS.filter(
    (need) => !applied.some((have) => have.module === need.module && have.file === need.file),
  ).map((need) => `${need.module}/${need.file}`);

const RunIdsSchema = z.array(z.string());

/** R19: the answer_v 0 rows' count and the sha256 of their run_ids sorted and joined with LF. */
export const exportedChecks = (
  readDb: Database.Database,
): Result<{ readonly count: number; readonly runIdsSha256: string }, StoreReadError> => {
  try {
    const ids = RunIdsSchema.parse(
      readDb
        .prepare('SELECT run_id FROM price_checks WHERE answer_v = 0 AND run_id IS NOT NULL')
        .pluck()
        .all(),
    ).toSorted((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    return {
      ok: true,
      value: {
        count: ids.length,
        runIdsSha256: createHash('sha256').update(ids.join('\n')).digest('hex'),
      },
    };
  } catch (error) {
    return failed('price_checks', error);
  }
};

const KeyRowsSchema = z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()])));

/** R19: which of `keys` the table holds, as `JSON.stringify` of each key, read 500 keys at a time through json_each of one bound array. */
export const presentKeys = (
  readDb: Database.Database,
  table: KeyTable,
  keys: readonly (readonly JsonValue[])[],
): Result<ReadonlySet<string>, StoreReadError> => {
  const columns = KEY_COLUMNS[table];
  const on = columns.map((column, i) => `t."${column}" = j.value ->> ${String(i)}`).join(' AND ');
  const names = columns.map((column) => `t."${column}"`).join(', ');
  try {
    const statement = readDb.prepare(
      `SELECT ${names} FROM json_each(?) AS j JOIN "${table}" AS t ON ${on}`,
    );
    const present = new Set<string>();
    for (let at = 0; at < keys.length; at += KEYS_PER_READ) {
      const rows = KeyRowsSchema.parse(
        statement.all(JSON.stringify(keys.slice(at, at + KEYS_PER_READ))),
      );
      for (const row of rows) {
        present.add(JSON.stringify(columns.map((column) => row[column] ?? null)));
      }
    }
    return { ok: true, value: present };
  } catch (error) {
    return failed(table, error);
  }
};

/** S36 R11: what the store holds at one old snapshot's (league, taken_at_ms). */
export type StashSnapshotState = {
  /** stash_snapshots rows at the key: 0 missing, 1 as imported, more doubled. */
  readonly rows: number;
  /** The first row's closed_at_ms: the import copies the old closed_ms (R8), a walk of the store's own has its own. */
  readonly closedAtMs: number | null;
  /** The first row's items are marked for the prune job (S29 R16). */
  readonly pruned: boolean;
  /** The first row's items as `JSON.stringify([tab_id, item_id])`. */
  readonly items: ReadonlySet<string>;
};

const HeadsSchema = z.array(
  z.object({
    id: z.number(),
    league: z.string(),
    taken_at_ms: z.number(),
    closed_at_ms: z.number().nullable(),
    pruned: z.number(),
  }),
);
const ItemKeysSchema = z.array(
  z.object({ snapshot_id: z.number(), tab_id: z.string(), item_id: z.string() }),
);

const HEADS_SQL =
  'SELECT s.id, s.league, s.taken_at_ms, s.closed_at_ms, EXISTS (SELECT 1 FROM stash_item_prunes AS p WHERE p.snapshot_id = s.id) AS pruned FROM json_each(?) AS j JOIN stash_snapshots AS s ON s.league = j.value ->> 0 AND s.taken_at_ms = j.value ->> 1 ORDER BY s.id';
const ITEMS_SQL =
  'SELECT snapshot_id, tab_id, item_id FROM stash_snapshot_items WHERE snapshot_id IN (SELECT value FROM json_each(?))';

const empty = (): StashSnapshotState => ({
  rows: 0,
  closedAtMs: null,
  pruned: false,
  items: new Set(),
});

/** One batch of keys: two statements, the heads then the first head's items of each key. */
const batchAt = (
  readDb: Database.Database,
  keys: readonly (readonly [string, number])[],
  out: Map<string, StashSnapshotState>,
): void => {
  const heads = HeadsSchema.parse(readDb.prepare(HEADS_SQL).all(JSON.stringify(keys)));
  const byKey = Map.groupBy(heads, (h) => JSON.stringify([h.league, h.taken_at_ms]));
  const firstIds = [...byKey.values()].flatMap((rows) => rows.slice(0, 1).map((h) => h.id));
  const items = Map.groupBy(
    ItemKeysSchema.parse(readDb.prepare(ITEMS_SQL).all(JSON.stringify(firstIds))),
    (i) => i.snapshot_id,
  );
  for (const key of keys) {
    const rows = byKey.get(JSON.stringify(key)) ?? [];
    const [head] = rows;
    out.set(
      JSON.stringify(key),
      head === undefined
        ? empty()
        : {
            rows: rows.length,
            closedAtMs: head.closed_at_ms,
            pruned: head.pruned === 1,
            items: new Set(
              (items.get(head.id) ?? []).map((i) => JSON.stringify([i.tab_id, i.item_id])),
            ),
          },
    );
  }
};

/**
 * S36 R11: the snapshot rows, the prune mark and the items at each (league, taken_at_ms), keyed by
 * `JSON.stringify([league, taken_at_ms])`, read 500 keys at a time through json_each of one bound array.
 */
export const stashSnapshotsAt = (
  readDb: Database.Database,
  keys: readonly (readonly [string, number])[],
): Result<ReadonlyMap<string, StashSnapshotState>, StoreReadError> => {
  try {
    const out = new Map<string, StashSnapshotState>();
    for (let at = 0; at < keys.length; at += KEYS_PER_READ) {
      batchAt(readDb, keys.slice(at, at + KEYS_PER_READ), out);
    }
    return { ok: true, value: out };
  } catch (error) {
    return failed('stash_snapshots', error);
  }
};

export type ListingFile = {
  readonly file: string;
  readonly expected: number;
  readonly found: number;
  readonly state: 'ok' | 'differs' | 'open' | 'no-source';
};

/** Reads on the read connection in this thread: only the per-file count, as the heavy read answers it. */
const countIn = (
  readDb: Database.Database,
  name: string,
  params: unknown,
): Awaited<ReturnType<Reads['run']>> => {
  if (name !== countsByFile.name) {
    return { ok: false, error: { code: 'store.read', detail: `no read ${name}` } };
  }
  try {
    return { ok: true, value: countsByFile.run(readDb, countsByFile.params.parse(params)) };
  } catch (error) {
    return failed(name, error);
  }
};

const inThreadCounts = (readDb: Database.Database): Reads => ({
  run: async (name, params) => Promise.resolve(countIn(readDb, name, params)),
});

/** R19: S9 R26's verdict for each export-pg/listing_snapshots file, every file judged, the open day included. */
export const listingFiles = async (deps: {
  readonly readDb: Database.Database;
  readonly fs: ArchiveFs;
  readonly clocks: StoreClocks;
  readonly yieldMacrotask: () => Promise<void>;
}): Promise<Result<readonly ListingFile[], StoreReadError>> => {
  const report = await verifyReads({
    reads: inThreadCounts(deps.readDb),
    fs: deps.fs,
    from: null,
    clocks: { ...deps.clocks, nowMs: () => FAR_FUTURE_MS },
    yieldMacrotask: deps.yieldMacrotask,
    derivers: [listingSnapshotsDeriver],
  });
  if (report.exit === 2) {
    return {
      ok: false,
      error: { code: 'store.read', detail: report.reason ?? 'verify did not run' },
    };
  }
  return { ok: true, value: report.files.filter((file) => file.file.startsWith(EXPORT_FILES)) };
};
