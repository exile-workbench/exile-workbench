//! The preflight (S9 R8): leftover tmp files go from the folders the program writes, then a run
//! stops when the state file is missing or the backup volume lacks the room for it.
use crate::archive;
use crate::args::{Args, Game};
use crate::output::{Event, Output, Reason};
use crate::settings;
use crate::state;
use crate::vision;
use ew_backup::clock::Clock;
use ew_backup::fs::{Fs, FsError};
use ew_backup::platform::Platform;
use serde_json::{Value, json};
use std::fmt;
use std::io::Write;
use std::path::{Path, PathBuf};

/// The free bytes kept beside the state file and its WAL: 64 MiB.
pub(crate) const FLOOR_BYTES: u64 = 67_108_864;

/// The names a killed run leaves: a copy in flight and SQLite's sidecars of a snapshot in flight.
const LEFTOVERS: [&str; 4] = [".tmp", ".tmp-wal", ".tmp-shm", ".tmp-journal"];

/// Why the preflight stopped the run (exit 2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stop {
    /// The game's state file is missing, or its stat failed.
    NoSource(Option<FsError>),
    /// The volume has fewer free bytes than the state, its WAL and the floor.
    Full {
        /// Free bytes on the backup volume.
        free: u64,
        /// The bytes the run needs.
        need: u64,
    },
    /// The free space could not be read (`GetLastError` code).
    Unavailable(u32),
}

impl Stop {
    /// The exit-2 reason.
    pub fn reason(&self) -> Reason {
        match self {
            Self::NoSource(_) => Reason::NoSource,
            Self::Full { .. } => Reason::Full,
            Self::Unavailable(_) => Reason::TargetUnavailable,
        }
    }

    /// The members of the reason's log line.
    pub fn members(&self) -> Vec<(&'static str, Value)> {
        match self {
            Self::NoSource(None) => Vec::new(),
            Self::NoSource(Some(error)) => vec![("why", json!(error.to_string()))],
            Self::Full { free, need } => vec![("free", json!(free)), ("need", json!(need))],
            Self::Unavailable(code) => vec![("code", json!(code))],
        }
    }
}

impl fmt::Display for Stop {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoSource(None) => write!(f, "the state file is missing"),
            Self::NoSource(Some(error)) => write!(f, "the state file cannot be read: {error}"),
            Self::Full { free, need } => write!(f, "{free} bytes free, {need} needed"),
            Self::Unavailable(code) => write!(f, "free space unreadable: os error {code}"),
        }
    }
}

fn is_leftover(path: &Path) -> bool {
    path.file_name()
        .map(|name| name.to_string_lossy().to_lowercase())
        .is_some_and(|name| LEFTOVERS.iter().any(|suffix| name.ends_with(suffix)))
}

/// The leftover files of the folders the program writes, and the folders it could not list.
fn leftovers(
    fs: &impl Fs,
    backup_dir: &Path,
    game: Game,
) -> (Vec<PathBuf>, Vec<(PathBuf, FsError)>) {
    let mut found = Vec::new();
    let mut failed = Vec::new();
    let mut dirs = vec![
        state::dir(backup_dir, game),
        vision::dest_dir(backup_dir, game),
    ];
    // A PoE2 run beside this one may hold a settings copy in flight (S26 R4).
    if settings::copied_by(game) {
        dirs.push(settings::dest_dir(backup_dir));
    }
    for dir in dirs {
        match archive::list_or_empty(fs, &dir) {
            Ok(entries) => found.extend(
                entries
                    .into_iter()
                    .filter(|entry| !entry.meta.is_dir)
                    .map(|entry| entry.path),
            ),
            Err(error) => failed.push((dir, error)),
        }
    }
    let archive = archive::dest_root(backup_dir, game);
    match fs.list_files_deep(&archive) {
        Ok(files) => found.extend(files),
        Err(FsError::NotFound(_)) => {}
        Err(error) => failed.push((archive, error)),
    }
    found.retain(|path| is_leftover(path));
    (found, failed)
}

/// Sweeps the leftovers, then checks the source and the free space; answers the state file plus
/// its WAL, the snapshot's bytes.
pub fn run(
    fs: &impl Fs,
    platform: &impl Platform,
    out: &mut Output<impl Write, impl Write, impl Clock>,
    args: &Args,
) -> Result<u64, Stop> {
    let (data_dir, backup_dir, game) = (&args.data_dir, &args.backup_dir, args.game);
    let (found, failed) = leftovers(fs, backup_dir, game);
    let mut removed = 0u64;
    for path in &found {
        match fs.remove(path) {
            Ok(()) => removed += 1,
            Err(error) => out.warn(
                Event::SweepFailed,
                &[
                    ("file", json!(path.display().to_string())),
                    ("why", json!(error.to_string())),
                ],
            ),
        }
    }
    for (dir, error) in &failed {
        out.warn(
            Event::SweepFailed,
            &[
                ("file", json!(dir.display().to_string())),
                ("why", json!(error.to_string())),
            ],
        );
    }
    if removed > 0 {
        out.info(Event::Swept, &[("removed", json!(removed))]);
    }

    let snapshot = snapshot_bytes(fs, data_dir, game)?;
    room(platform, backup_dir, snapshot)?;
    Ok(snapshot)
}

/// The state file plus its WAL: what the snapshot may write.
fn snapshot_bytes(fs: &impl Fs, data_dir: &Path, game: Game) -> Result<u64, Stop> {
    let state = match fs.stat(&state::source(data_dir, game)) {
        Ok(Some(meta)) if !meta.is_dir => meta.len,
        Ok(_) => return Err(Stop::NoSource(None)),
        Err(error) => return Err(Stop::NoSource(Some(error))),
    };
    let wal = match fs.stat(&state::wal(data_dir, game)) {
        Ok(meta) => meta.map_or(0, |meta| meta.len),
        Err(error) => return Err(Stop::NoSource(Some(error))),
    };
    Ok(state.saturating_add(wal))
}

/// `backup.full` unless the backup volume holds `bytes` plus the 64 MiB floor.
fn room(platform: &impl Platform, backup_dir: &Path, bytes: u64) -> Result<(), Stop> {
    let need = bytes.saturating_add(FLOOR_BYTES);
    let free = platform.free_bytes(backup_dir).map_err(Stop::Unavailable)?;
    if free < need {
        return Err(Stop::Full { free, need });
    }
    Ok(())
}

/// Every run's space check before the snapshot (R38, R48): the snapshot plus the copies this run
/// makes (after the cap, the last whole file included; files R10 and R11 skip are not listed,
/// so a resumed run needs only what is left) plus the floor.
pub fn room_for_copies(
    platform: &impl Platform,
    backup_dir: &Path,
    snapshot: u64,
    copies: u64,
) -> Result<(), Stop> {
    room(platform, backup_dir, snapshot.saturating_add(copies))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::harness::{World, backup, data};
    use std::error::Error;

    fn leftover_files() -> Vec<PathBuf> {
        vec![
            state::dir(&backup(), Game::Poe2).join("state-poe2-2026-10-29.db.tmp"),
            state::dir(&backup(), Game::Poe2).join("state-poe2-2026-10-29.db.tmp-wal"),
            archive::dest_root(&backup(), Game::Poe2)
                .join("trade2-fetch")
                .join("2026-10-28.jsonl.tmp"),
            vision::dest_dir(&backup(), Game::Poe2).join("ab.png.tmp-shm"),
            settings::dest_dir(&backup()).join("settings-2026-10-29.json.tmp-journal"),
        ]
    }

    #[test]
    fn leftover_tmp_files_and_a_volume_under_state_plus_wal_plus_64_mib_free_are_swept_exit_2_backup_full_and_nothing_else_is_created()
    -> Result<(), Box<dyn Error>> {
        let mut world = World::new();
        world
            .fs
            .add_file(&state::wal(&data(), Game::Poe2), vec![0; 1000]);
        for path in leftover_files() {
            world.fs.add_file(&path, b"partial".to_vec());
        }
        // state (5 bytes) + WAL (1000) + the floor, one byte short.
        world.platform = world
            .platform
            .clone()
            .with_free_bytes(Ok(5 + 1000 + FLOOR_BYTES - 1));
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 2);
        assert_eq!(ran.outcome.reason, Some("backup.full"));
        assert!(ran.stdout.is_empty());
        assert_eq!(world.fs.list_files_deep(&backup())?, Vec::<PathBuf>::new());
        assert_eq!(ran.events().last().map(String::as_str), Some("backup.full"));

        // One byte more and the same folder passes.
        world.platform = world
            .platform
            .clone()
            .with_free_bytes(Ok(5 + 1000 + FLOOR_BYTES));
        assert_eq!(world.run()?.outcome.exit, 0);
        Ok(())
    }

    #[test]
    fn an_absent_state_file_with_a_leftover_tmp_removes_it_exits_2_backup_no_source_prints_no_progress_and_creates_no_file()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        world.fs.remove(&state::source(&data(), Game::Poe2))?;
        let leftover = state::dir(&backup(), Game::Poe2).join("state-poe2-2026-10-29.db.tmp");
        world.fs.add_file(&leftover, b"partial".to_vec());
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 2);
        assert_eq!(ran.outcome.reason, Some("backup.no_source"));
        assert!(ran.stdout.is_empty());
        assert_eq!(world.fs.list_files_deep(&backup())?, Vec::<PathBuf>::new());
        Ok(())
    }

    #[test]
    fn the_sweep_removes_tmp_files_only_in_poe2_state_archive_vision_and_settings_and_leaves_the_root_and_other_folders()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let swept = leftover_files();
        let kept = [
            backup().join("left.tmp"),
            backup().join("other").join("left.tmp"),
            state::dir(&backup(), Game::Poe2).join("notes.txt"),
        ];
        for path in swept.iter().chain(&kept) {
            world.fs.add_file(path, b"x".to_vec());
        }
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 0);
        for path in &swept {
            assert_eq!(world.fs.file(path), None, "{}", path.display());
        }
        for path in &kept {
            assert_eq!(
                world.fs.file(path),
                Some(b"x".to_vec()),
                "{}",
                path.display()
            );
        }
        assert!(ran.events().contains(&"backup.swept".to_string()));
        Ok(())
    }

    #[test]
    fn a_poe1_preflight_sweeps_only_the_poe1_state_archive_and_vision_folders_and_never_the_settings_folder()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let swept = [
            state::dir(&backup(), Game::Poe1).join("state-poe1-2026-10-29.db.tmp"),
            archive::dest_root(&backup(), Game::Poe1)
                .join("trade-search")
                .join("2026-10-28.jsonl.tmp"),
            vision::dest_dir(&backup(), Game::Poe1).join("ab.png.tmp-shm"),
        ];
        // PoE2's leftovers and its settings copy may be a PoE2 run's copies in flight.
        let kept = leftover_files();
        for path in swept.iter().chain(&kept) {
            world.fs.add_file(path, b"x".to_vec());
        }
        let ran = world.run_poe1()?;
        assert_eq!(ran.outcome.exit, 0);
        for path in &swept {
            assert_eq!(world.fs.file(path), None, "{}", path.display());
        }
        for path in &kept {
            assert_eq!(
                world.fs.file(path),
                Some(b"x".to_vec()),
                "{}",
                path.display()
            );
        }
        Ok(())
    }
}
