//! The archive copies (S9 R10): each closed day file of `archive\<game>\<stream>\` that has no copy
//! of its size is copied, oldest day first across streams. Copies are never removed or shortened.
use crate::args::Game;
use crate::copy::{Job, Kind, Problem};
use crate::state::is_day;
use ew_backup::fs::{Entry, Fs, FsError};
use std::path::{Path, PathBuf};

const DAY_FILE: &str = ".jsonl";

/// The archive folder `<dataDir>\archive\<game>`.
pub fn source_root(data_dir: &Path, game: Game) -> PathBuf {
    data_dir.join("archive").join(game.folder())
}

/// The archive copies `<backup-dir>\<game>\archive`.
pub fn dest_root(backup_dir: &Path, game: Game) -> PathBuf {
    backup_dir.join(game.folder()).join("archive")
}

/// What the archive listing found.
#[derive(Debug, Default)]
pub struct Plan {
    /// Closed files to copy, oldest day first, then by stream.
    pub jobs: Vec<Job>,
    /// Closed files whose copy has the same size: not read.
    pub skipped: u32,
    /// Files and folders that could not be judged, and copies larger than their source.
    pub problems: Vec<Problem>,
}

/// The day of a day file's name, `None` for any other file.
fn day_of(entry: &Entry) -> Option<String> {
    let name = entry.path.file_name()?.to_str()?;
    let day = name.strip_suffix(DAY_FILE)?;
    (!entry.meta.is_dir && is_day(day)).then(|| day.to_string())
}

/// Lists a folder, answering an empty list when it does not exist.
pub fn list_or_empty(fs: &impl Fs, dir: &Path) -> Result<Vec<Entry>, FsError> {
    match fs.list(dir) {
        Ok(entries) => Ok(entries),
        Err(FsError::NotFound(_)) => Ok(Vec::new()),
        Err(error) => Err(error),
    }
}

/// Lists the closed day files of every stream against `today`: a file is closed when its name is
/// older than max(`today`, the newest name in its folder), so a stepped-back clock never closes
/// the day the daemon still writes. A folder holding no day file and at least one folder is a
/// group (S11 R27): each of its sub-folders is a stream `<group>\<sub>`, one level deep.
pub fn plan(fs: &impl Fs, data_dir: &Path, backup_dir: &Path, game: Game, today: &str) -> Plan {
    let mut plan = Plan::default();
    let mut found: Vec<(String, String, Job)> = Vec::new();
    let root = source_root(data_dir, game);
    let streams = match list_or_empty(fs, &root) {
        Ok(entries) => entries,
        Err(error) => {
            plan.problems.push(Problem::new(&root, error.to_string()));
            return plan;
        }
    };
    let dest = dest_root(backup_dir, game);
    for stream in streams.iter().filter(|entry| entry.meta.is_dir) {
        let Some(name) = stream.path.file_name() else {
            continue;
        };
        let Some(files) = listed(fs, &stream.path, &mut plan) else {
            continue;
        };
        let is_group = !files.iter().any(|entry| day_of(entry).is_some())
            && files.iter().any(|entry| entry.meta.is_dir);
        if !is_group {
            let stream_name = name.to_string_lossy().into_owned();
            let at = Stream {
                name: &stream_name,
                dest_dir: dest.join(name),
                today,
            };
            plan_stream(fs, &files, &at, &mut plan, &mut found);
            continue;
        }
        for sub in files.iter().filter(|entry| entry.meta.is_dir) {
            let Some(sub_name) = sub.path.file_name() else {
                continue;
            };
            let Some(sub_files) = listed(fs, &sub.path, &mut plan) else {
                continue;
            };
            let stream_name = format!("{}\\{}", name.to_string_lossy(), sub_name.to_string_lossy());
            let at = Stream {
                name: &stream_name,
                dest_dir: dest.join(name).join(sub_name),
                today,
            };
            plan_stream(fs, &sub_files, &at, &mut plan, &mut found);
        }
    }
    found.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
    plan.jobs = found.into_iter().map(|(_, _, job)| job).collect();
    plan
}

/// One stream folder's place in the listing.
struct Stream<'a> {
    name: &'a str,
    dest_dir: PathBuf,
    today: &'a str,
}

/// Lists a stream or group folder, recording a failure as a problem.
fn listed(fs: &impl Fs, dir: &Path, plan: &mut Plan) -> Option<Vec<Entry>> {
    match fs.list(dir) {
        Ok(files) => Some(files),
        Err(error) => {
            plan.problems.push(Problem::new(dir, error.to_string()));
            None
        }
    }
}

/// Judges the closed day files of one stream folder's listing.
fn plan_stream(
    fs: &impl Fs,
    files: &[Entry],
    at: &Stream<'_>,
    plan: &mut Plan,
    found: &mut Vec<(String, String, Job)>,
) {
    let days: Vec<(String, &Entry)> = files
        .iter()
        .filter_map(|entry| day_of(entry).map(|day| (day, entry)))
        .collect();
    let newest = days.iter().map(|(day, _)| day.as_str()).max();
    let horizon = newest
        .map_or(at.today, |newest| newest.max(at.today))
        .to_string();
    for (day, entry) in days.into_iter().filter(|(day, _)| *day < horizon) {
        let Some(file_name) = entry.path.file_name() else {
            continue;
        };
        let dest = at.dest_dir.join(file_name);
        match fs.stat(&dest) {
            Ok(Some(copy)) if copy.len == entry.meta.len => plan.skipped += 1,
            Ok(Some(copy)) if copy.len > entry.meta.len => {
                let why = format!(
                    "the copy {} holds {} bytes, more than its source's {}",
                    dest.display(),
                    copy.len,
                    entry.meta.len
                );
                plan.problems.push(Problem::new(&entry.path, why));
            }
            Ok(_) => {
                let job = Job {
                    kind: Kind::Archive,
                    source: entry.path.clone(),
                    dest,
                    bytes: entry.meta.len,
                    sha256: None,
                };
                found.push((day, at.name.to_string(), job));
            }
            Err(error) => plan.problems.push(Problem::new(&dest, error.to_string())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::harness::{DAY_MS, World, backup};
    use ew_backup::clock::Clock;
    use ew_backup::mem_fs::IoKind;
    use std::error::Error;

    fn copy_of(day: &str) -> PathBuf {
        dest_root(&backup(), Game::Poe2)
            .join("trade2-fetch")
            .join(format!("{day}.jsonl"))
    }

    #[test]
    fn with_days_d_minus_2_d_minus_1_and_d_only_the_two_closed_days_are_copied_also_after_the_clock_steps_back_into_d_minus_1()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        for day in ["2026-10-28", "2026-10-29", "2026-10-30"] {
            world.add_archive("trade2-fetch", day, format!("{day}\n").into_bytes());
        }
        let first = world.run()?;
        assert_eq!(first.outcome.exit, 0);
        assert_eq!(
            world.fs.file(&copy_of("2026-10-28")),
            Some(b"2026-10-28\n".to_vec())
        );
        assert_eq!(
            world.fs.file(&copy_of("2026-10-29")),
            Some(b"2026-10-29\n".to_vec())
        );
        assert_eq!(world.fs.file(&copy_of("2026-10-30")), None);

        // A time sync moves the wall clock back into D-1: the newest name still holds D open.
        world.clock.set_wall_ms(world.clock.wall_ms() - DAY_MS);
        let second = world.run()?;
        assert_eq!(second.outcome.exit, 0);
        assert_eq!(second.outcome.copied, 0);
        assert_eq!(world.fs.file(&copy_of("2026-10-30")), None);

        // A fresh backup with the clock already in D-1: D's name closes D-1, D stays open.
        let stepped = World::new();
        for day in ["2026-10-28", "2026-10-29", "2026-10-30"] {
            stepped.add_archive("trade2-fetch", day, format!("{day}\n").into_bytes());
        }
        stepped.clock.set_wall_ms(stepped.clock.wall_ms() - DAY_MS);
        assert_eq!(stepped.run()?.outcome.copied, 2);
        assert!(stepped.fs.file(&copy_of("2026-10-29")).is_some());
        assert_eq!(stepped.fs.file(&copy_of("2026-10-30")), None);
        Ok(())
    }

    #[test]
    fn a_day_file_grown_by_one_line_is_copied_again_byte_equal_and_an_unchanged_one_is_skipped_with_none_of_its_bytes_read()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        world.add_archive("trade2-fetch", "2026-10-27", b"one\n".to_vec());
        world.add_archive("trade2-fetch", "2026-10-28", b"two\n".to_vec());
        assert_eq!(world.run()?.outcome.copied, 2);

        // A late line lands in a closed file after its copy.
        let grown = world.add_archive("trade2-fetch", "2026-10-28", b"two\nlate\n".to_vec());
        let unchanged = source_root(&crate::run::harness::data(), Game::Poe2)
            .join("trade2-fetch")
            .join("2026-10-27.jsonl");
        let reads_before = world.fs.io_log().len();
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 0);
        assert_eq!((ran.outcome.copied, ran.outcome.skipped), (1, 1));
        assert_eq!(
            world.fs.file(&copy_of("2026-10-28")),
            Some(b"two\nlate\n".to_vec())
        );
        assert_eq!(
            world.fs.file(&copy_of("2026-10-27")),
            Some(b"one\n".to_vec())
        );
        let second_run = world.fs.io_log().split_off(reads_before);
        assert!(
            !second_run
                .iter()
                .any(|op| op.kind == IoKind::Read && op.path == unchanged)
        );
        assert!(
            second_run
                .iter()
                .any(|op| op.kind == IoKind::Read && op.path == grown)
        );
        Ok(())
    }

    fn copy_in(stream: &str, day: &str) -> PathBuf {
        dest_root(&backup(), Game::Poe2)
            .join(stream)
            .join(format!("{day}.jsonl"))
    }

    #[test]
    fn a_folder_holding_only_sub_folders_is_a_group_and_each_sub_folder_is_copied_as_a_stream_beside_a_plain_stream_closed_days_only()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let days = ["2026-10-28", "2026-10-29", "2026-10-30"];
        for stream in [
            "trade2-fetch",
            "export-pg\\agent_price_items",
            "export-pg\\listing_snapshots",
        ] {
            for day in days {
                world.add_archive(stream, day, format!("{stream} {day}\n").into_bytes());
            }
        }
        let listed = plan(
            &world.fs,
            &crate::run::harness::data(),
            &backup(),
            Game::Poe2,
            "2026-10-30",
        );
        assert!(listed.problems.is_empty());
        let order: Vec<PathBuf> = listed.jobs.iter().map(|job| job.dest.clone()).collect();
        assert_eq!(
            order,
            vec![
                copy_in("export-pg\\agent_price_items", "2026-10-28"),
                copy_in("export-pg\\listing_snapshots", "2026-10-28"),
                copy_in("trade2-fetch", "2026-10-28"),
                copy_in("export-pg\\agent_price_items", "2026-10-29"),
                copy_in("export-pg\\listing_snapshots", "2026-10-29"),
                copy_in("trade2-fetch", "2026-10-29"),
            ]
        );

        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 0);
        assert_eq!(ran.outcome.copied, 6);
        for stream in [
            "trade2-fetch",
            "export-pg\\agent_price_items",
            "export-pg\\listing_snapshots",
        ] {
            for day in ["2026-10-28", "2026-10-29"] {
                assert_eq!(
                    world.fs.file(&copy_in(stream, day)),
                    Some(format!("{stream} {day}\n").into_bytes())
                );
            }
            assert_eq!(world.fs.file(&copy_in(stream, "2026-10-30")), None);
        }
        Ok(())
    }

    /// S36 AC13: the PoE1 export's streams group under `poe1\archive\export-pg\<table>` as PoE2's do.
    #[test]
    fn groups_poe1_export_pg_days() -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let streams = ["export-pg\\listing_snapshots", "export-pg\\stash_tabs"];
        for stream in streams {
            for day in ["2026-10-28", "2026-10-29", "2026-10-30"] {
                world.fs.add_file(
                    &source_root(&crate::run::harness::data(), Game::Poe1)
                        .join(stream)
                        .join(format!("{day}.jsonl")),
                    format!("{stream} {day}\n").into_bytes(),
                );
            }
        }
        let poe1_copy = |stream: &str, day: &str| {
            dest_root(&backup(), Game::Poe1)
                .join(stream)
                .join(format!("{day}.jsonl"))
        };
        let listed = plan(
            &world.fs,
            &crate::run::harness::data(),
            &backup(),
            Game::Poe1,
            "2026-10-30",
        );
        assert!(listed.problems.is_empty());
        let order: Vec<PathBuf> = listed.jobs.iter().map(|job| job.dest.clone()).collect();
        assert_eq!(
            order,
            vec![
                poe1_copy("export-pg\\listing_snapshots", "2026-10-28"),
                poe1_copy("export-pg\\stash_tabs", "2026-10-28"),
                poe1_copy("export-pg\\listing_snapshots", "2026-10-29"),
                poe1_copy("export-pg\\stash_tabs", "2026-10-29"),
            ]
        );
        let group = backup().join("poe1").join("archive").join("export-pg");
        assert!(order.iter().all(|dest| dest.starts_with(&group)));
        Ok(())
    }

    #[test]
    fn a_folder_holding_day_files_stays_a_stream_and_a_group_is_read_one_level_deep_only()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        // A stream with a day file keeps its own path, a folder inside it is not a stream.
        world.add_archive("trade2-fetch", "2026-10-28", b"plain\n".to_vec());
        world.add_archive("trade2-fetch\\inner", "2026-10-28", b"inner\n".to_vec());
        // A group's sub-folder is a stream, a folder below it is not.
        world.add_archive("export-pg\\meta", "2026-10-28", b"meta\n".to_vec());
        world.add_archive(
            "export-pg\\meta\\deeper",
            "2026-10-28",
            b"deeper\n".to_vec(),
        );
        // A group whose only sub-folder holds no day file copies nothing.
        world.add_archive("nested\\a\\b", "2026-10-28", b"two levels\n".to_vec());
        world.add_archive("trade2-fetch", "2026-10-30", b"open\n".to_vec());

        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 0);
        assert_eq!(ran.outcome.copied, 2);
        assert_eq!(
            world.fs.file(&copy_in("trade2-fetch", "2026-10-28")),
            Some(b"plain\n".to_vec())
        );
        assert_eq!(
            world.fs.file(&copy_in("export-pg\\meta", "2026-10-28")),
            Some(b"meta\n".to_vec())
        );
        assert_eq!(
            world.fs.file(&copy_in("trade2-fetch\\inner", "2026-10-28")),
            None
        );
        assert_eq!(
            world
                .fs
                .file(&copy_in("export-pg\\meta\\deeper", "2026-10-28")),
            None
        );
        assert_eq!(world.fs.file(&copy_in("nested\\a\\b", "2026-10-28")), None);
        assert_eq!(world.fs.file(&copy_in("nested\\a", "2026-10-28")), None);
        Ok(())
    }

    #[test]
    fn a_copy_larger_than_its_source_fails_naming_it_and_stays_unchanged()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let source = world.add_archive("trade2-fetch", "2026-10-28", b"short\n".to_vec());
        world.add_archive("trade2-fetch", "2026-10-29", b"other\n".to_vec());
        world
            .fs
            .add_file(&copy_of("2026-10-28"), b"longer copy\n".to_vec());
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 1);
        assert_eq!(ran.outcome.failed, vec![source.display().to_string()]);
        assert_eq!(
            world.fs.file(&copy_of("2026-10-28")),
            Some(b"longer copy\n".to_vec())
        );
        assert_eq!(
            world.fs.file(&copy_of("2026-10-29")),
            Some(b"other\n".to_vec())
        );
        let failed = ran
            .stderr
            .iter()
            .find(|line| line["event"] == "backup.copy_failed")
            .ok_or("no copy_failed line")?;
        assert_eq!(failed["level"], 50);
        assert_eq!(failed["file"], source.display().to_string());
        Ok(())
    }
}
