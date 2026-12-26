# builds

S35 R11: owns `build_runs`, `build_characters` and `build_sightings` in each game's store (migration
`0001-builds.sql`). Provides the peer `buildsFor(game)` = that game's `Store.builds`, undefined with no store. No route and
no job.

- Writes: only `daemon --rebuild builds [--game poe1|poe2] [--data-dir <abs>]` (R12; `--game` absent = poe2, no
  `--from`). It holds `daemon.lock`, reads the game's `export-pg/build_snapshots`, `build_characters` and
  `build_sightings` streams (the newest line per key: newest `exportedAt`, then the later file and line), upserts them by
  old id in ops of at most 500 rows (a row rewritten only when a column differs, never deleted) and prints one line
  `{ mode, game, exit, runs, characters, sightings, skipped, changed, reason }`: `runs`/`characters`/`sightings` the
  rows read, `skipped` the lines it could not map, `changed` the rows inserted or changed (0 on a second run). Exit 0,
  1 (a line skipped), 2 (did not run: the lock, an open, read or write failure). The fitness scan
  `packages/config/fitness/build-tables-writers.test.ts` keeps every other writer out (AC11).
- The upserts `Store.builds.upsertRuns`, `upsertCharacters`, `upsertSightings` take rows by old id and answer the rows
  changed: they are the seam for S36's PoE1 import.
- Reads: the agent module's doors `GET /v1/agent/builds` and `/v1/agent/builds/summary`
  (`apps/daemon/src/modules/agent/builds/`) call `Store.builds.list` and `summary`.

Out: the harvest (D-S35-3): no worker writes new runs in M3d; a new league's doors answer the archive's last run.
