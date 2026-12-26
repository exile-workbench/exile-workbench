//! The state snapshot (S9 R9): `VACUUM INTO` a `.tmp`, `integrity_check` it, then rename it to
//! `state-<game>-<day>.db`, or to `.bad-<ts>` when the check fails. Two progress steps.
//!
//! Also the UTC day names every module uses (R34: day names come from the wall clock).
use crate::args::{Args, Game};
use crate::output::{Event, Output};
use ew_backup::clock::Clock;
use ew_backup::fs::{Fs, FsError};
use ew_backup::sqlite::Sqlite;
use serde_json::json;
use std::io::Write;
use std::path::{Path, PathBuf};

const MS_PER_DAY: i64 = 86_400_000;

/// The live state file `<dataDir>\state-<game>.db`.
pub fn source(data_dir: &Path, game: Game) -> PathBuf {
    data_dir.join(format!("state-{}.db", game.folder()))
}

/// The live state file's WAL.
pub fn wal(data_dir: &Path, game: Game) -> PathBuf {
    with_suffix(&source(data_dir, game), "-wal")
}

/// The snapshot folder `<backup-dir>\<game>\state`.
pub fn dir(backup_dir: &Path, game: Game) -> PathBuf {
    backup_dir.join(game.folder()).join("state")
}

/// The snapshot's final file name of `day`.
pub fn day_file(game: Game, day: &str) -> String {
    format!("state-{}-{day}.db", game.folder())
}

/// The UTC day `YYYY-MM-DD` of wall clock `wall_ms` (days from the civil calendar, proleptic
/// Gregorian).
pub fn utc_day(wall_ms: i64) -> String {
    let days = wall_ms.div_euclid(MS_PER_DAY) + 719_468;
    let era = days.div_euclid(146_097);
    let day_of_era = days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 {
        shifted_month + 3
    } else {
        shifted_month - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

/// True when `text` has the shape `YYYY-MM-DD`.
pub fn is_day(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 10
        && bytes.iter().enumerate().all(|(at, byte)| match at {
            4 | 7 => *byte == b'-',
            _ => byte.is_ascii_digit(),
        })
}

/// `path` with `suffix` appended to its file name.
pub fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut text = path.as_os_str().to_owned();
    text.push(suffix);
    PathBuf::from(text)
}

/// Takes the day's snapshot and checks it, printing one progress step for the snapshot and one
/// for the check, failed or not. Answers the failed file's name on `Err`: the run exits 1 and
/// retention does not run.
pub fn copy<F: Fs, S: Sqlite, C: Clock>(
    fs: &F,
    sqlite: &S,
    out: &mut Output<impl Write, impl Write, impl Clock>,
    clock: &C,
    args: &Args,
    day: &str,
) -> Result<(), String> {
    let folder = dir(&args.backup_dir, args.game);
    let target = folder.join(day_file(args.game, day));
    let tmp = with_suffix(&target, ".tmp");
    let file = json!(target.display().to_string());
    let source = source(&args.data_dir, args.game);
    // SQLite opens both paths itself: the guard judges them right before (N3). The
    // check and SQLite's open (here, `set_journal_delete` and `integrity_check` on the `.tmp`)
    // leave a race a link swapped in between could win. Accepted: one user's own folders, and
    // only a process already running as that user could swap one, which could write there anyway.
    let snapshot = fs
        .mkdirp(&folder)
        .and_then(|()| fs.admit_read(&source))
        .and_then(|()| fs.admit_write(&tmp))
        .map_err(|error| error.to_string())
        .and_then(|()| {
            sqlite
                .vacuum_into(&source, &tmp)
                .map_err(|error| error.to_string())
        });
    match snapshot {
        Ok(path) => out.info(Event::SnapshotPath, &[("path", json!(path.name()))]),
        Err(why) => {
            out.error(
                Event::SnapshotFailed,
                &[("file", file), ("why", json!(why))],
            );
            out.step();
            out.step();
            return Err(target.display().to_string());
        }
    }
    out.step();
    let checked = match sqlite.integrity_check(&tmp) {
        Ok(()) => match fs.rename(&tmp, &target) {
            Ok(()) => {
                out.info(Event::StateCopied, &[("file", file)]);
                Ok(())
            }
            Err(error) => {
                // The tmp is removed, and a failed removal is added after the rename's error.
                let why = match fs.remove(&tmp) {
                    Ok(()) | Err(FsError::NotFound(_)) => error.to_string(),
                    Err(removal) => format!("{error}, and the tmp file stays: {removal}"),
                };
                out.error(
                    Event::SnapshotFailed,
                    &[("file", file), ("why", json!(why))],
                );
                Err(target.display().to_string())
            }
        },
        Err(lines) => {
            let bad = with_suffix(&target, &format!(".bad-{}", clock.wall_ms()));
            let kept = match fs.rename(&tmp, &bad) {
                Ok(()) => json!(bad.display().to_string()),
                Err(error) => json!(format!("{} stays: {error}", tmp.display())),
            };
            out.error(
                Event::IntegrityFailed,
                &[("file", kept), ("lines", json!(lines))],
            );
            Err(target.display().to_string())
        }
    };
    out.step();
    checked
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::harness::{World, backup, data};
    use std::error::Error;

    #[test]
    fn utc_days_follow_the_civil_calendar_and_ignore_the_time_of_day() {
        assert_eq!(utc_day(0), "1970-01-01");
        assert_eq!(utc_day(-1), "1969-12-31");
        assert_eq!(utc_day(1_761_782_400_000), "2025-10-30");
        assert_eq!(utc_day(1_793_318_400_000 + MS_PER_DAY - 1), "2026-10-30");
        assert_eq!(utc_day(951_782_400_000), "2000-02-29");
        assert!(is_day("2026-10-30"));
        assert!(!is_day("2026-1-30x"));
        assert!(!is_day("2026_10_30"));
    }

    #[test]
    fn a_passing_snapshot_leaves_the_day_file_and_no_tmp_and_a_failing_integrity_check_keeps_a_bad_file_replaces_nothing_and_skips_retention()
    -> Result<(), Box<dyn Error>> {
        let state = dir(&backup(), Game::Poe2);
        let today = state.join("state-poe2-2026-10-30.db");
        let tmp = state.join("state-poe2-2026-10-30.db.tmp");

        let passing = World::new();
        let ran = passing.run()?;
        assert_eq!(ran.outcome.exit, 0);
        assert_eq!(passing.fs.file(&today), Some(b"state".to_vec()));
        assert_eq!(passing.fs.file(&tmp), None);

        // Older snapshots retention would thin out, and in one world today's copy of a run before.
        for earlier in [None, Some(b"earlier".to_vec())] {
            let mut failing = World::new();
            failing.sqlite = failing
                .sqlite
                .clone()
                .with_integrity(Err(vec!["*** in database main ***".into()]));
            let old: Vec<PathBuf> = (1..=12)
                .map(|day| state.join(format!("state-poe2-2026-09-{day:02}.db")))
                .collect();
            for path in &old {
                failing.fs.add_file(path, b"old".to_vec());
            }
            if let Some(bytes) = &earlier {
                failing.fs.add_file(&today, bytes.clone());
            }
            let ran = failing.run()?;
            assert_eq!(ran.outcome.exit, 1);
            assert_eq!(failing.fs.file(&today), earlier);
            assert_eq!(failing.fs.file(&tmp), None);
            let bad = with_suffix(&today, &format!(".bad-{}", failing.clock.wall_ms()));
            assert_eq!(failing.fs.file(&bad), Some(b"state".to_vec()));
            for path in &old {
                assert_eq!(failing.fs.file(path), Some(b"old".to_vec()));
            }
            let events = ran.events();
            assert!(events.contains(&"backup.integrity_failed".to_string()));
            assert!(!events.contains(&"backup.retention".to_string()));
            assert!(!events.contains(&"backup.state_copied".to_string()));
        }
        assert!(data().is_absolute());
        Ok(())
    }

    #[test]
    fn vacuum_into_runs_only_after_the_guard_admits_its_source_as_a_read_and_its_tmp_as_a_write()
    -> Result<(), Box<dyn Error>> {
        let source = source(&data(), Game::Poe2);
        let tmp = dir(&backup(), Game::Poe2).join("state-poe2-2026-10-30.db.tmp");
        let ran = World::new().run()?;
        let vacuum = format!(
            "sqlite.vacuum_into {} -> {}",
            source.display(),
            tmp.display()
        );
        let at = |entry: &str| ran.journal.iter().position(|seen| seen == entry);
        let read = at(&format!("fs.admit_read {}", source.display())).ok_or("no admit_read")?;
        let write = at(&format!("fs.admit_write {}", tmp.display())).ok_or("no admit_write")?;
        let vacuum_at = at(&vacuum).ok_or("no vacuum_into")?;
        assert!(read < vacuum_at && write < vacuum_at, "{:#?}", ran.journal);

        let refused = World::new();
        refused.fs.fail_on(&tmp, FsError::Refused(tmp.clone()));
        let ran = refused.run()?;
        assert_eq!(ran.outcome.exit, 1);
        assert!(!ran.journal.contains(&vacuum), "{:#?}", ran.journal);
        assert!(ran.events().contains(&"backup.snapshot_failed".to_string()));
        Ok(())
    }

    #[test]
    fn a_snapshot_whose_rename_fails_removes_its_tmp_and_exits_1() -> Result<(), Box<dyn Error>> {
        let state = dir(&backup(), Game::Poe2);
        let today = state.join("state-poe2-2026-10-30.db");
        let tmp = state.join("state-poe2-2026-10-30.db.tmp");
        let world = World::new();
        world.fs.fail_on(
            &today,
            FsError::Io {
                path: today.clone(),
                code: Some(5),
                msg: "access denied".into(),
            },
        );
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 1);
        assert_eq!(world.fs.file(&tmp), None);
        assert!(ran.events().contains(&"backup.snapshot_failed".to_string()));
        Ok(())
    }
}
