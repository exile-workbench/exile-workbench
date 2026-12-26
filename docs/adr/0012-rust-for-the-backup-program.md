# ADR-0012: The backup program is a Rust CLI

Status: accepted. Adds exception 4 to ADR-0001's closed list.

## Decision

- S9's backup program (X52) is one Rust binary, `ew-backup.exe`, built from the crate `native/backup`
  in the cargo workspace `native/`. Everything else in S9 and S10 stays TypeScript.
- The boundary is a CLI: paths in (`--data-dir`, `--backup-dir`, `--game`), `progress n/m` lines on
  stdout, JSON log lines on stderr, exit 0/1/2. No object graph crosses it. The output format is a
  contract fixture in `packages/contracts/fixtures/backup/`, checked by a Rust test and a TS test.
- The binary enters Windows background mode and sets its own CPU class in the first lines of `main`.
  S10 spawns it directly: no Node preload, no koffi for the backup.
- SQLite is `rusqlite` with `bundled`, its SQLite on the same major.minor as better-sqlite3's, checked
  by one fixture on both sides. The store's TS `snapshotStateFile` stays for S18 and S9 R39, and a
  differential test keeps the two snapshots equal on the same input.
- Every pre-1.0 crate has an exact `=` pin and a thin trait in front.
  `unsafe` lives in one module, the Windows calls, each block with a `// SAFETY:` comment.
- cargo builds the exe only in the ship build and in the native tests' own setup, behind a content-hash
  stamp of `native/` (ADR-0010's rule). Other daemon builds copy a fresh exe into `dist/` or none. The
  gate runs `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` and `cargo deny` only when
  `native/**` or the backup fixtures changed, or on a full run. A missing cargo is did-not-run, never a pass.
- A change under `native/**` selects the daemon target in ADR-0010's changed-only build and deploy:
  the exe ships in the daemon's `dist/`.

## Why

- Background mode (`PROCESS_MODE_BACKGROUND_BEGIN`) is accepted only for the current process
  (Microsoft Learn `SetPriorityClass`). A Node child needed a koffi preload to reach it (S10 E-S10-9,
  never verified). A native binary sets it before it opens a file.
- The backup is an offline batch tool with a narrow boundary.

## Counter-argument

A second language in a repo that ADR-0001 kept to one: a second toolchain on the build machine, a
second lint and test loop, a Rust compile of the SQLite amalgamation in every clean daemon build, and
two `VACUUM INTO` call sites that can drift. The answer: the crate is one small program behind a CLI,
its rules are the TS spec's ACs, and the drift is caught by the version fixture and the differential
test. The rejected alternative is the koffi preload in a Node child (S10 E-S10-9).

## Scope of the exception

Only `native/**`. A new Rust component needs its own ADR line here or a new ADR.

- `ew-vision.exe`, the crate `native/vision` (S39 D-S39-3): one picture of the game window, read by
  Windows' own text recognition, its lines as JSON on stdout. Why Rust: Node has no binding to that recogniser, and
  a native add-on would put WinRT into the daemon's process. The boundary is again a CLI, its contract the spec's
  section "The program's contract" with the fixture `packages/contracts/fixtures/vision/program-output.json`. It is
  built, stamped and gated with the backup program. `unsafe` stays in its `platform.rs`; the WinRT calls are the
  `windows` crate's safe ones. Cost: a process per press, and a second program in `dist/`.
- `ew-pob.exe`, the crate `native/pob-cli` (S40 D-S40-7): the
  command line of the daemon's pob module, a thin client over loopback HTTP, its contract
  `packages/contracts/src/pob/pob.ts` with the fixture `packages/contracts/fixtures/pob/run.json`. Why Rust: it starts
  once per call and holds no logic. The module itself stays TypeScript, because PoB's own Lua does the calculations.
