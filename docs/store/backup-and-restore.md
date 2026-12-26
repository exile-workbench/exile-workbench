# Backup and restore (S9 R6, R26, R28, R31, S26)

The archive is the source of truth for listings and paid answers. The state file is a cache of it
plus what only the state file holds. A backup copies both, a restore puts a verified copy back and
re-derives the rows written after it from the archive.

## Backup layout

Files under `<backup-dir>` (default `<dataDir>\backups`; name a folder on another disk):

| Path | What |
|---|---|
| `poe2/state/state-poe2-<YYYY-MM-DD>.db` | the day's verified snapshot, UTC day of the run's wall clock |
| `poe2/state/state-poe2-<YYYY-MM-DD>.db.bad-<ts>` | a copy that failed `integrity_check`, kept for inspection |
| `poe2/archive/<stream>/<YYYY-MM-DD>.jsonl` | a byte copy of a closed day file |
| `poe2/vision/<sha256>.png` | a byte copy of an image file |
| `settings/settings-<YYYY-MM-DD>.json` | the day's copy of `settings.json` |
| `backup.lock` | the program's own lock, held open with share mode none |
| `*.tmp`, `*.tmp-wal`, `*.tmp-shm`, `*.tmp-journal` | a copy in flight, never a final name, removed by the next run's preflight |

PoE1's copies (`--game poe1`, S26 R1-R4) lie under `poe1/` the same way: `poe1/state/state-poe1-<day>.db`,
`poe1/archive/`, `poe1/vision/`, with their own lock `poe1/backup.lock`, so the two games' runs never wait for
each other. A PoE1 run copies no `settings.json`: both games share the file, the PoE2 run copies it.

Retention keeps the 7 newest `state-poe2-<day>.db` files plus the oldest file of each UTC month. It
never removes `.bad-*` files, archive copies, vision copies or settings copies. Each game's run thins out only its own.

## A backup by hand

S10's daily job runs the program, `backup-poe1` for PoE1 while its store is open (S26 R5). A hand run, from `dist\`, with absolute paths:

```powershell
.\ew-backup.exe --data-dir <dataDir> --backup-dir <backup-dir> --game <poe2|poe1>
```

Each flag once, nothing else. It prints `progress n/m` lines on stdout and one event per failure on
stderr.

| Exit | Meaning |
|---|---|
| 0 | every step passed |
| 1 | a copy failed a check or a source broke an invariant: the run went on with the next file |
| 2 | did not run: bad arguments (`backup.bad_args`), a refused target (`backup.bad_target`), an unavailable target (`backup.target_unavailable`), the lock held (`backup.locked`), or preflight (`backup.no_source`, `backup.full`) |

The program runs beside a running daemon: it opens nothing under `<dataDir>` for writing.

## Check the store against the archive

`daemon` is the daemon's entry with its usual `--data-dir`.

```powershell
daemon --rebuild verify [--game poe1|poe2] [--from YYYY-MM-DD]
```

Without `--game` it checks PoE2 (S26 R8). It needs no lock and runs beside a running daemon. One JSON report line on stdout, logs on stderr.
Exit 0 no file differs, 1 a closed day file differs or rows have no day file, 2 it did not run (state
file absent or unstamped, archive unreadable). Today's open day file is reported `open` and never
sets exit 1.

## Restore

1. Stop the daemon.
2. Pick a verified copy: `<backup-dir>\poe2\state\state-poe2-<day>.db` (never a `.bad-*` file).
3. Delete the old sidecars first, stopping on any error, so a stale WAL never replays onto the copy:
   `foreach ($f in '<dataDir>\state-poe2.db-wal', '<dataDir>\state-poe2.db-shm') { if (Test-Path $f) { Remove-Item $f -ErrorAction Stop } }`
4. Check both are gone: `Test-Path <dataDir>\state-poe2.db-wal, <dataDir>\state-poe2.db-shm` prints
   `False` twice. Anything else: stop here, the daemon or another process still holds the file.
5. Copy the verified copy over the state file:
   `Copy-Item <backup-dir>\poe2\state\state-poe2-<day>.db <dataDir>\state-poe2.db -Force -ErrorAction Stop`
6. Re-derive the rows written after the copy: `daemon --rebuild repair --from <day>`.
   It takes `daemon.lock`, starts no route and no job, and prints one JSON report line.
   Exit 0 every op committed, 1 an op was refused (named in `refused`, its `store-rejected` line
   written), 2 it did not run or did not finish (`store-locked` when a daemon still runs, or
   `incomplete` set: run it again, every op is idempotent). A state file that fails `quick_check`
   stops the run at its first op with `incomplete` reason `store.corrupt ...` and exit 2: restore
   another copy.
7. Start the daemon.

For PoE1 the same steps with `poe1` in every folder and file name, and step 6 as
`daemon --rebuild repair --game poe1 --from <day>`: it opens `state-poe1.db` alone under `daemon.lock`.

## What a restore cannot bring back

- `price_checks` rows written after the copy: they are not derived from the archive.
- `meta` values written after the copy.
- The bank's state after the copy: a bank cold start reads the copy's snapshot (S2 R23).
