//! `ew-backup`: the Exile Workbench backup program (S9 R6, ADR-0012).
//!
//! `ew-backup --data-dir <abs> --backup-dir <abs> --game poe1|poe2` copies the game's state snapshot,
//! closed archive days and vision images, a PoE2 run also `settings.json`, into the backup folder.
//! An operator's `--no-cap` lifts R38's per-run cap for one catch-up run; S10's job never passes it.
//! stdout holds only `progress n/m` lines, stderr JSON log lines. Exit 0 every step passed, 1 a
//! copy failed its check, 2 the run did not run.
#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations)]
#![warn(clippy::unwrap_used, clippy::expect_used)]

mod archive;
mod args;
mod copy;
mod output;
mod preflight;
mod retention;
mod run;
mod settings;
mod state;
mod target;
mod vision;

use ew_backup::clock::SystemClock;
use ew_backup::fs::StdFs;
use ew_backup::log::Log;
use ew_backup::platform::WindowsPlatform;
use ew_backup::sqlite::Rusqlite;
use std::process::ExitCode;

/// Builds the real ports and runs one backup. The arguments are read inside the run, after the
/// priority is set (R37). stdout is written line by line, each progress line flushed (R14).
fn main() -> ExitCode {
    let clock = SystemClock::new();
    let out = output::Output::new(
        std::io::stdout().lock(),
        Log::new(std::io::stderr().lock()),
        clock,
    );
    let ports = run::Ports {
        platform: WindowsPlatform,
        clock,
        sqlite: Rusqlite,
        locker: run::FileLocker,
        out,
    };
    let outcome = run::run(
        ports,
        std::env::args_os().skip(1),
        run::DEFAULT_CAP,
        StdFs::new,
    );
    ExitCode::from(outcome.exit)
}
