# ADR-0002: Storage = SQLite + append-only archive files + DuckDB. One-shot export from PostgreSQL

Status: accepted.

## How we use data (measured in the store of the old pricer)

Counts of SQL features in its code, comments included:

| Feature | Count |
|---|---|
| JSON paths into GGG payloads (`raw::jsonb ->> 'item'`, `jsonb_array_elements WITH ORDINALITY`) | 143 |
| JOIN | 108 |
| LATERAL ("newest row per key", multi-arm item matching ranked by `ORDER BY rank, ts DESC LIMIT 1`) | 23 |
| DISTINCT ON | 16 |
| percentiles (`WITHIN GROUP`) | 3 |
| INSERT / ON CONFLICT upsert / UPDATE | 41 / 26 / ~34 |
| DELETE | 0 |

**Our data work is complex hand-written SQL over JSON plus point lookups by key, not CRUD.** SQLite
has no LATERAL, DISTINCT ON or percentiles, so these queries are rewritten whatever the tool:
- "newest per key" becomes `ROW_NUMBER() OVER (...)` or a correlated subquery;
- the one percentile (`ArchiveReferenceAsync`) runs per click, so it is computed in TS or SQLite. A
  live path never depends on DuckDB.

## Decision

- **SQLite, WAL, one file per game** (`state-poe1.db`, `state-poe2.db`), behind `packages/store` only.
  **Every table read by key or joined in a live request lives here**:
  - job state, stash tabs, mod liquidity, `rates`, `meta` (bank snapshot, baselines);
  - my listings and reprices, the sales ledger;
  - price checks and suggest steps, item scans. The 48 h cache is a query over these, not a table;
  - the typed item model (`item_versions`, `item_mods`, `item_mod_stats`);
  - comparables and their check links;
  - **listing snapshots without `raw`**: the scalars and the fields extracted at write (base type,
    name, frame, ilvl, flags, mod lines), indexed by (league, listing id, ts) and by base type.
    The cache, the offline band and the Meta screen read them by key;
  - **poe.ninja**: the newest 7+ payloads per league (the spike guard reads 6 back);
  - **exchange snapshots**: the newest per (league, want, have);
  - **agent doors**: `agent_searches` (replayed by key within 60 min), `agent_price_items`, `agent_characters`;
  - build-demand tables (`build_*`) and voyage state.
  Settings stay a JSON file (today `service-config.json`), not a table.
  Measured in PG the old key-read part is ~0.6 GB for PoE1 (largest: `item_mod_stats` 137 MB, `item_mods` 111 MB,
  `comparables` 85 MB, `item_versions` 72 MB), plus `agent_searches` 173 MB.
- **Archive files hold only the bulk raw payloads.** They are append-only per game, table and day.
  JSONL is written while the day is open. Parquet compaction arrives with DuckDB. This covers:
  - the verbatim `raw` of listing snapshots (most of the 1.2 GB in PG);
  - poe.ninja payloads older than the newest 7 (most of the 1.1 GB);
  - stash snapshot items' `raw` (no reader today, the parsed columns stay in SQLite);
  - older exchange snapshots.
  A row in SQLite points at its payload in the archive (file + offset). The raw answer is always kept.
- **The typed item model is derived at write time**. The old service rewrote
  `item_versions` and `item_mod_stats` whole at every start. A model change
  is a migration job that runs in chunks off the start path.
- **Backup**: a daily `VACUUM INTO` snapshot of each state file (see Amendments) to a folder the user names,
  verified by `PRAGMA integrity_check` on the copy and renamed only after it passes. Archive files
  are append-only, so a backup copies only the closed days that are new.
- **Images** (vision, voyage) are files named by content hash (`vision/<game>/<sha256>.png`). Their
  metadata rows live in SQLite.
- **Query layer: Kysely on better-sqlite3**:
  - Kysely is a typed SQL builder: CTEs, lateral and correlated subqueries, window functions and
    `sql` fragments, all with inferred result types. That is our query shape.
  - **The schema is SQL.** Migrations are plain `.sql` files, one folder per module, applied at
    start by our runner (~50 lines), which records `(module, file)` in a `schema_migrations` table.
    No library owns the migration format, and parallel modules never collide on one counter.
  - **Types come from the schema.** `kysely-codegen` runs against a freshly migrated temp-file
    database (its CLI opens its own connection, so `:memory:` is unreachable) and writes
    `db.generated.ts`. A `--verify` gate leg fails when the file is stale. Each module's migration folder lives in the module's
    own folder and is handed to the runner by the registry.
  - JSON columns are TEXT, which also keeps byte-for-byte replay (the old schema chose text over
    jsonb for this). Results are parsed with `ParseJSONResultsPlugin` (the built-in
    `SqliteDialect` returns JSON as strings, per the Kysely docs). A JSON path read by key gets a
    generated column or an expression index.
  - Only `packages/store` imports Kysely, so a later switch rewrites the store's query modules only.
- **better-sqlite3**, not `node:sqlite`. The latter is "Stability 1.2 - Release candidate" in Node 24/26.
  better-sqlite3 runs only in the daemon (a pinned Node), so there is no Electron rebuild.
- **One writer connection** in the daemon, batched transactions. Read-only connections in worker threads.
  Every writer (routes, jobs, refreshers, agent doors) keeps its
  transactions short: one check, one page, one stash tab.
- **STRICT tables** for every SQLite table. DuckDB's SQLite scanner raises a type-mismatch error on a
  mistyped value.
- **DuckDB arrives with the first analytics feature** (grading), not before. When it runs:
  - it lives in a worker thread (amended: an S10 child process, see Amendments) with `memory_limit` and `threads` set, because the game shares the PC;
  - it reads the archive files and a snapshot of the state file (`VACUUM INTO` / backup API),
    **never a live ATTACH**. A long reader blocks WAL checkpoints, DuckDB warns about several SQLite
    copies in one process, and its `sqlite` extension installs at runtime (an offline installation would fail);
  - analytics are raw SQL through `@duckdb/node-api` (npm 2.0.0-r.1).

## Data migration

The old pricer kept its data in PostgreSQL. `tools/export-pg` moves it once per game: it reads PostgreSQL read-only, writes the
archive files, fills SQLite and streams the images. It is of use only to who ran the old pricer.

- **Every table moves.** Tables read by key go to SQLite, bulk payloads to archive files, PNG bytes to files. The typed model is
  derived again by the new code, then compared with the old rows.
- **Verification (exit 0/1/2)**: per table, row count, first and last timestamp and a hash of the sorted
  primary keys, equal in source and target. Per image, the sha256 of its bytes against the file name.
- The daemon never reads PostgreSQL at runtime.

## Why

- One program for one user has one writing process and no network clients: a database server costs a start, an upkeep and slow tests for nothing.
- Point queries and joins in live requests go to SQLite. Rare heavy scans go to DuckDB.
- Measured: ~80 % of the old 21 GB were images, and the key-read tables are ~0.6 GB.

## Alternatives rejected

- **Drizzle 0.45**:
  - for: no own code for schema and CRUD;
  - against: the schema is a TS DSL, not SQL. Complex queries (our majority) fall back to `sql`
    strings that lose types. drizzle-kit snapshots and the coming 1.0 migration format are owned by the library.
- Price checks and scans in archive files (the first draft): `MyMarketAsync` reads them by key per
  listing, and Parquet turns that into scans.
- Whole listing snapshots in the archive (the second draft): the 48 h cache and the offline band read them by key per click.
- Everything in SQLite, raw included: one ~3.5 GB file per game makes every backup and
  `VACUUM INTO` copy the cold payloads too.
- Plain SQL with our own row-type generator: no types for query results.
- Prisma, TypeORM, MikroORM: entity tracking gives nothing to this workload. Prisma is ~116 MB unpacked.

## Amendments

- The state snapshot, for the backup and for DuckDB, is `VACUUM INTO`, not the backup API. The backup API restarts on every write by another connection (better-sqlite3 api.md `.backup()`), and the daemon writes while the backup child runs.
- The backup program is a Rust CLI, `ew-backup.exe`, with its own `VACUUM INTO` through rusqlite. The store's TS `snapshotStateFile` stays for DuckDB (S18) and S9 R39's measurement. A differential test keeps the two snapshots equal on the same input, and one fixture keeps their SQLite on the same major.minor.
- `tools/export-pg` reads PostgreSQL through the `pg` package, not DuckDB's postgres extension. The read stays one read-only snapshot, and DuckDB stays out of the export.
- DuckDB runs in an S10 child process (the daemon's `node.exe` running the bundle entry `grading-worker.mjs`), not a worker thread. `memory_limit`, `threads` and the idle exit stay.
