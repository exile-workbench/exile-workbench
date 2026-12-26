# export-pg

`--game poe1|poe2` picks the old archive (absent = `poe2`, S36 R1). A PoE2 run is S11's, as below; a PoE1 run
copies `apt_archive` the same way into `state-poe1.db`, `archive\poe1\` and `vision\poe1\` (S36, the PoE1
runbook below).

Copies the old PoE2 PostgreSQL archive (`apt_archive_poe2`) into the data folder (S11). Every old row
goes raw into stream `export-pg/<table>`, every image into `vision/poe2/<sha256>.png`, and the rows the
new modules read into SQLite (`price_checks`, `listing_snapshots`, `my_listings`, `merchant_sales`,
`sold_stamps`) through the store's writer, with a watermark per append table. Then it verifies both
halves against the same read-only snapshot. PostgreSQL is only read: the one connection is read-only,
inside one `REPEATABLE READ READ ONLY` transaction that ends with `ROLLBACK`. It sends no GGG request.

## Runbook

1. Close the game.
2. Stop the old service (APT Plus): a client session left on the database makes the tool exit 2 `pg.busy`.
3. Stop the daemon: the tool takes `daemon.lock`, a running daemon makes it exit 2 `store.locked`.
4. Run `--census` and fill the pre-registration file `prereg-s11-export-pg.md` from
   its line before the first export.
5. Run the export.
6. Run `daemon --rebuild liquidity --data-dir <dir>` (the report's `next` names it on exit 0).
7. Run `daemon --rebuild verify --data-dir <dir>`.
8. Start the daemon.
9. Re-run the export at each decommission of an old part: it imports only what is past each watermark.
10. Before any decommission, wait until the export's UTC day has closed and one backup has copied every
    `export-pg` day (the backup report names them).

## Commands

Run from the repo root, with the daemon stopped.

```text
node tools/export-pg/src/main.ts --data-dir <dir> --pg-password-file <file> --census
node tools/export-pg/src/main.ts --data-dir <dir> --pg-password-file <file>
node tools/export-pg/src/main.ts --data-dir <dir> --pg-password-file <file> --verify-only
node tools/export-pg/src/main.ts --data-dir <dir> --pg-password-file <file> --verify-only --deep
```

The connection defaults to `127.0.0.1:17850`, user `apt`, database `apt_archive_poe2`
(`--pg-host`, `--pg-port`, `--pg-user`, `--pg-database`). A database name that does not end in
`_poe2` exits 2 before connecting. The password is the password file's first line. It is never
printed or written.

`--census` opens no store and writes nothing: it prints one JSON line of counts. The export prints
one JSON report line and appends the same object to stream `export-pg-runs`. `--verify-only` checks
an earlier export, writes nothing and prints its report only.

A re-run appends a line to a full table's stream only for a row that is new or changed since that
key's newest line; an unchanged table appends nothing. An image a run hashed to its name is recorded
in stream `export-pg-images` with its size and modification time, and a later verify reads it again
only when the file is missing or its size or time changed. `--deep` (with the export or with
`--verify-only`) reads every image again. The report's `imagesVerified` counts the images trusted by
their record and those read and hashed. Silent disk corruption that keeps a file's size and time is
found only by `--deep`.

With `--game poe1` the database defaults to `apt_archive`. A name ending in `_poe2` exits 2
`pg.wrong-game` before connecting; inside the snapshot, before the first page, the tool reads
`current_database()` and the old `meta` row `game`, and exits 2 `pg.wrong-game` with nothing written when
the name ends in `_poe2` or the stamp is present and not `poe1` (a PoE1 database has no stamp). The state
file must also hold the stash scripts `stash/0001`-`0004` (S29), else the start-the-daemon exit 2.

## PoE1 runbook

The tool starts nothing: no Docker, no PostgreSQL, no service, no daemon. Each start and stop below is
the user's, by hand.

1. Close the game.
2. The old service is dead and must not be running (S36 D-S36-1): never start it for the export. Any
   other client on the database makes the tool exit 2 `pg.busy`.
3. Start only the old PostgreSQL container, from the old repo's `infra/compose.yaml`:
   `docker compose -f infra/compose.yaml up -d apt-pg`. When PostgreSQL is not running, the tool
   exits 2 with S11 R1's connect failure `pg.connect`.
4. Stop the daemon: a running daemon makes the tool exit 2 `store.locked`.
5. Run `--game poe1 --census` and fill the pre-registration file
   `prereg-s36-export-pg-poe1.md` from its line before the first export.
6. Run the export with `--game poe1`.
7. Run `daemon --rebuild liquidity --game poe1 --data-dir <dir>` (the report's `next` names it on exit 0).
8. Run `daemon --rebuild builds --game poe1 --data-dir <dir>` (S35 R12).
9. Run `daemon --rebuild verify --game poe1 --data-dir <dir>`.
10. Start the daemon.
11. Before the old PostgreSQL container and Docker are removed, wait until the export's UTC day has closed and one backup has copied every
    `export-pg` day of `archive\poe1` (the backup report names them). The daily job copies at most 1 GiB a run (S9 R38).
    A catch-up by hand with `--no-cap` is the user's decision, each time (S9 D-S9-10); without it the daily runs catch up alone:
    - The user sets the backup folder first: `settings.json` section `backup`, member `dir` (default
      `<dataDir>\backups`, S10 R23); `<dir>` below is that folder, so the daily job continues from the same copies.
    - Close the game: the program does not check for it; only the daily job's start condition and its game poll do (S10 R11, R17).
    - The daemon may keep running: the program takes only `<backup-dir>\poe1\backup.lock`, never `daemon.lock` (S9 R7). It
      opens the state file read-only, or, when SQLite refuses the read-only open, through R4's read-write fallback that
      runs only `VACUUM INTO` (S9 R9). Neither path writes a page of the state file; with the daemon open, the snapshot
      connection is never the last one, so its close does not checkpoint the WAL. This is read from the code, not tried
      against a live daemon. A daily `backup-poe1` run that starts meanwhile exits 2 `backup.locked` and runs again at its
      next wake.
    - The run first checks that the backup volume holds the state file, its WAL, every closed file still to copy and
      64 MiB; else it exits 2 `backup.full` naming `free` and `need`, before writing anything. The daily capped run checks
      the same way for the files it copies that day, but when they do not fit it still takes the snapshot, defers every
      file and exits 1 with a `backup.full` warning (S9 R48): in the Jobs screen's log it means the backup volume needs room.
    - Run `dist\ew-backup.exe --data-dir <dataDir> --backup-dir <dir> --game poe1 --no-cap` from the daemon's folder.
      It is paced as the daily run: S9 R36 counts the source read, the write and the read-back against 8 MiB/s, so
      26 GB takes 3 x 26,000,000,000 / 8,388,608 = about 9,300 s, about 2.6 h (from the code, not measured).
    - Exit 0 and the last stderr line `backup.done` with `"deferred":0` and `"uncapped":true` = every closed day copied.
      Exit 1 names each failed file: run the same command again; copied files are skipped. Exit 2 did not run.

```text
node tools/export-pg/src/main.ts --game poe1 --data-dir <dir> --pg-password-file <file> --census
node tools/export-pg/src/main.ts --game poe1 --data-dir <dir> --pg-password-file <file>
node tools/export-pg/src/main.ts --game poe1 --data-dir <dir> --pg-password-file <file> --verify-only
```

Exit 0: every table, target and image verified; exit 1: the report names each difference; exit 2: the
run did not run or did not finish (the reason on stderr), see Exit codes.

## Exit codes

| Code | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | every table, target and image verified `ok` or `absent`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 1    | a table, target or image differs, or the store refused an op (the report names it)                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2    | the run did not run: a bad flag, `--game` or database name, an unreadable password file, a connect (`pg.connect`) or auth failure, a timeout, `pg.busy`, `pg.wrong-game`, an unknown table or column type, `store.locked`, the daemon never run at this build, an archive or write failure; or the run did not finish: an unexpected error mid-run prints `export-pg did not finish: <reason>` and no report line, every page the store took stays, and the next run imports the lines it left unstored (R7a) and goes on |

## Streams it writes

- `export-pg/<table>`: one line per old row, `{ v: 1, table, exportedAt, row }`.
- `export-pg-runs`: one report line per run.
- `vision/<game>/<sha256>.png`: each image once, by its hash.

Streams are written under the game's archive root, `archive\poe2\` or `archive\poe1\`.
