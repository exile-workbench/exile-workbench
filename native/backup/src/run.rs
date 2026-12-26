//! One backup run (S9 R6, R37, R38): priority, arguments, target guard, folder, lock, preflight,
//! listing under the cap, then the state snapshot, archive, vision and settings copies, and
//! retention after a passing snapshot.
//!
//! Every effect goes through a port, so the whole run is tested over the fakes of
//! `ew_backup::mem_fs`. Every copy goes through `ew_backup::pace::copy_paced`.
use crate::archive;
use crate::args::{self, Args, Cap, Game};
use crate::copy::{Copier, Problem};
use crate::output::{Event, Output, Reason};
use crate::preflight;
use crate::retention;
use crate::settings;
use crate::state;
use crate::target::{self, Refusal};
use crate::vision;
use ew_backup::clock::Clock;
use ew_backup::fs::{Fs, FsError};
use ew_backup::lock::{self, Lock, LockError};
use ew_backup::log::Level;
use ew_backup::platform::Platform;
use ew_backup::sqlite::Sqlite;
use serde_json::{Value, json};
use std::ffi::OsString;
use std::io::Write;
use std::path::{Path, PathBuf};

mod cap;

/// R38's default cap on the archive and vision bytes one run copies: 1 GiB. `--no-cap` lifts it.
pub const DEFAULT_CAP: u64 = 1_073_741_824;

/// The lock file's name inside [`lock_dir`] (R7).
const LOCK_FILE: &str = "backup.lock";

/// The folder of the run lock: one lock per game, so two games' runs never refuse each other
/// (S26 R3). PoE2's stays in the backup folder itself.
fn lock_dir(backup_dir: &Path, game: Game) -> PathBuf {
    match game {
        Game::Poe1 => backup_dir.join(game.folder()),
        Game::Poe2 => backup_dir.to_path_buf(),
    }
}

/// The run lock as a port (R7): the real one holds a file, a test's holds nothing.
pub trait Locker {
    /// What keeps the lock until it is dropped.
    type Held;
    /// Takes the lock at `path` at once, with no retry.
    fn hold(&self, path: &Path) -> Result<Self::Held, LockError>;
}

/// The real lock: `ew_backup::lock::hold`, share mode none.
#[derive(Debug, Clone, Copy, Default)]
pub struct FileLocker;

impl Locker for FileLocker {
    type Held = Lock;

    fn hold(&self, path: &Path) -> Result<Lock, LockError> {
        lock::hold(path)
    }
}

/// Every port of a run but the file system, which is built once the arguments are read.
#[derive(Debug)]
pub struct Ports<P, C: Clock, S, L, O: Write, E: Write> {
    /// The Windows calls.
    pub platform: P,
    /// Monotonic time for the pace, wall time for day names.
    pub clock: C,
    /// The snapshot and the integrity check.
    pub sqlite: S,
    /// The run lock.
    pub locker: L,
    /// stdout and stderr.
    pub out: Output<O, E, C>,
}

/// How a run ended (the spec's `Outcome`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outcome {
    /// 0 every step passed, 1 a copy failed a check or a source broke an invariant, 2 did not run.
    pub exit: u8,
    /// Files copied: archive, vision and settings.
    pub copied: u32,
    /// Files whose copy is already there.
    pub skipped: u32,
    /// Files the cap left for a later run.
    pub deferred: u32,
    /// The files and steps that failed.
    pub failed: Vec<String>,
    /// The exit-2 event, when the run did not run.
    pub reason: Option<&'static str>,
    /// Whether R38's cap held: `backup.done` names an uncapped run.
    pub cap: Cap,
}

impl Outcome {
    fn stopped(reason: Reason) -> Self {
        Self {
            exit: 2,
            copied: 0,
            skipped: 0,
            deferred: 0,
            failed: Vec::new(),
            reason: Some(reason.name()),
            cap: Cap::Capped,
        }
    }
}

/// The members naming a file error and its OS code.
fn fs_members(error: &FsError) -> Vec<(&'static str, Value)> {
    let mut members = vec![("why", json!(error.to_string()))];
    if let FsError::Io {
        code: Some(code), ..
    } = error
    {
        members.push(("code", json!(code)));
    }
    members
}

/// Runs one backup over `ports`. `argv` is read only after the priority is set (R37), and the
/// file system `open_fs` builds from the two folders only after that. `cap` is R38's.
pub fn run<P, C, S, L, O, E, F>(
    ports: Ports<P, C, S, L, O, E>,
    argv: impl IntoIterator<Item = OsString>,
    cap: u64,
    open_fs: impl FnOnce(&Path, &Path) -> Result<F, FsError>,
) -> Outcome
where
    P: Platform,
    C: Clock,
    S: Sqlite,
    L: Locker,
    O: Write,
    E: Write,
    F: Fs,
{
    let mut ports = ports;
    ports.set_priority();
    let mut outcome = match ports.open(argv, open_fs) {
        Ok((args, fs, _held, snapshot)) => ports.copy_all(&fs, &args, cap, snapshot),
        Err(stopped) => stopped,
    };
    // stdout is flushed before the done line, so the line names the exit the run returns.
    if !ports.out.finish() && outcome.exit == 0 {
        outcome.exit = 1;
    }
    if outcome.reason.is_none() {
        ports.log_done(&outcome);
        if !ports.out.finish() && outcome.exit == 0 {
            outcome.exit = 1;
        }
    }
    outcome
}

impl<P, C, S, L, O, E> Ports<P, C, S, L, O, E>
where
    P: Platform,
    C: Clock,
    S: Sqlite,
    L: Locker,
    O: Write,
    E: Write,
{
    /// R37: background mode, then the idle class, each failure one line, then the read-back.
    /// Entering background mode resets the class to NORMAL, and the class call after it keeps
    /// background mode (E23).
    fn set_priority(&mut self) {
        let background = self.platform.begin_background();
        if let Err(code) = background {
            self.priority_failed("PROCESS_MODE_BACKGROUND_BEGIN", code);
        }
        let idle = self.platform.set_idle_class();
        if let Err(code) = idle {
            self.priority_failed("IDLE_PRIORITY_CLASS", code);
        }
        let mut members = vec![("background", json!(background.is_ok()))];
        for (name, read) in [
            ("class", self.platform.priority_class()),
            ("memoryPriority", self.platform.memory_priority()),
        ] {
            match read {
                Ok(value) => members.push((name, json!(value))),
                Err(code) => {
                    members.push((name, Value::Null));
                    members.push(("readError", json!(code)));
                }
            }
        }
        self.out.info(Event::Priority, &members);
    }

    fn priority_failed(&mut self, value: &str, code: u32) {
        self.out.warn(
            Event::PriorityFailed,
            &[
                ("call", json!("SetPriorityClass")),
                ("value", json!(value)),
                ("code", json!(code)),
            ],
        );
    }

    fn stop(&mut self, reason: Reason, members: &[(&str, Value)]) -> Outcome {
        self.out.error(Event::Stopped(reason), members);
        Outcome::stopped(reason)
    }

    /// A refused backup folder: a broken rule is `backup.bad_target`, an unresolved path
    /// `backup.target_unavailable`.
    fn refuse(&mut self, refusal: Refusal) -> Outcome {
        match refusal {
            Refusal::Rule(rule) => self.stop(Reason::BadTarget, &[("rule", json!(rule.name()))]),
            Refusal::Unresolved(error) => self.stop(Reason::TargetUnavailable, &fs_members(&error)),
        }
    }

    /// Arguments, target guard, folder, lock and preflight: every exit-2 step.
    fn open<F: Fs>(
        &mut self,
        argv: impl IntoIterator<Item = OsString>,
        open_fs: impl FnOnce(&Path, &Path) -> Result<F, FsError>,
    ) -> Result<(Args, F, L::Held, u64), Outcome> {
        let args = args::parse(argv)
            .map_err(|error| self.stop(Reason::BadArgs, &[("why", json!(error.to_string()))]))?;
        let (data, backup) = (&args.data_dir, &args.backup_dir);
        target::absolute(backup).map_err(|refusal| self.refuse(refusal))?;
        let fs = open_fs(data, backup)
            .map_err(|error| self.stop(Reason::TargetUnavailable, &fs_members(&error)))?;
        target::judge(&fs, backup, data).map_err(|refusal| self.refuse(refusal))?;
        let lock_dir = lock_dir(backup, args.game);
        fs.mkdirp(&lock_dir)
            .map_err(|error| self.stop(Reason::TargetUnavailable, &fs_members(&error)))?;
        let lock_path = lock_dir.join(LOCK_FILE);
        // The lock opens outside the port: the guard judges its path right before (N3).
        fs.admit_write(&lock_path)
            .map_err(|error| self.stop(Reason::TargetUnavailable, &fs_members(&error)))?;
        let held = self.locker.hold(&lock_path).map_err(|error| match error {
            LockError::Busy => self.stop(Reason::Locked, &[]),
            LockError::Unavailable(code) => self.stop(
                Reason::TargetUnavailable,
                &[("code", json!(code)), ("why", json!(error.to_string()))],
            ),
        })?;
        let snapshot = preflight::run(&fs, &self.platform, &mut self.out, &args)
            .map_err(|stop| self.stop(stop.reason(), &stop.members()))?;
        Ok((args, fs, held, snapshot))
    }

    /// The listing, then every copy step and retention. `snapshot`: the state file plus its WAL.
    fn copy_all<F: Fs>(&mut self, fs: &F, args: &Args, cap: u64, snapshot: u64) -> Outcome {
        let (data, backup) = (&args.data_dir, &args.backup_dir);
        let today = state::utc_day(self.clock.wall_ms());
        let archive = archive::plan(fs, data, backup, args.game, &today);
        let vision = vision::plan(fs, data, backup, args.game);
        let mut problems: Vec<&Problem> = archive.problems.iter().chain(&vision.problems).collect();
        let settings_problem;
        let settings = match settings::present(fs, data, args.game) {
            Ok(size) => size,
            Err(error) => {
                settings_problem = Problem::new(&settings::source(data), error.to_string());
                problems.push(&settings_problem);
                None
            }
        };
        let mut failed = Vec::new();
        for problem in problems {
            let file = problem.path.display().to_string();
            self.out.error(
                Event::CopyFailed,
                &[("file", json!(file)), ("why", json!(problem.why))],
            );
            failed.push(file);
        }
        let listed = archive.jobs.into_iter().chain(vision.jobs);
        let fixed = (snapshot, settings.unwrap_or(0));
        let (jobs, later, room) =
            match cap::split(&self.platform, &mut self.out, args, fixed, listed, cap) {
                Ok(split) => split,
                Err(stop) => return self.stop(stop.reason(), &stop.members()),
            };
        self.out
            .start(2 + jobs.len() as u64 + u64::from(settings.is_some()));
        let snapshot = state::copy(fs, &self.sqlite, &mut self.out, &self.clock, args, &today);
        if let Err(file) = &snapshot {
            failed.push(file.clone());
        }
        let mut copied = 0u32;
        let mut copier = Copier::new(fs, &self.clock);
        for job in &jobs {
            let file = job.source.display().to_string();
            match copier.copy_job(job) {
                Ok(bytes) => {
                    copied += 1;
                    let members = [("file", json!(file)), ("bytes", json!(bytes))];
                    self.out.info(job.kind.copied(), &members);
                }
                Err(error) => {
                    let members = [("file", json!(file)), ("why", json!(error.to_string()))];
                    self.out.error(Event::CopyFailed, &members);
                    failed.push(file);
                }
            }
            self.out.step();
        }
        if let Some(size) = settings {
            let file = settings::source(data).display().to_string();
            match settings::copy(&mut copier, data, backup, &today, size) {
                Ok(bytes) => {
                    copied += 1;
                    let members = [("file", json!(file)), ("bytes", json!(bytes))];
                    self.out.info(Event::SettingsCopied, &members);
                }
                Err(error) => {
                    let members = [("file", json!(file)), ("why", json!(error.to_string()))];
                    self.out.error(Event::CopyFailed, &members);
                    failed.push(file);
                }
            }
            self.out.step();
        }
        if snapshot.is_ok() {
            retention::run(fs, &mut self.out, backup, args.game, &today);
        }
        Outcome {
            exit: u8::from(!failed.is_empty() || room == cap::Room::Short),
            copied,
            skipped: archive.skipped + vision.skipped,
            deferred: u32::try_from(later.len()).unwrap_or(u32::MAX),
            failed,
            reason: None,
            cap: args.cap,
        }
    }

    fn log_done(&mut self, outcome: &Outcome) {
        let level = if outcome.failed.is_empty() && outcome.exit == 0 {
            Level::Info
        } else {
            Level::Error
        };
        let mut members = vec![
            ("exit", json!(outcome.exit)),
            ("copied", json!(outcome.copied)),
            ("skipped", json!(outcome.skipped)),
            ("deferred", json!(outcome.deferred)),
            ("failed", json!(outcome.failed)),
        ];
        // Only an operator's run carries the member, so the daily run's line stays as it was.
        if outcome.cap == Cap::Uncapped {
            members.push(("uncapped", json!(true)));
        }
        self.out.log(level, Event::Done, &members);
    }
}

/// The fakes of a whole run, for every module's tests.
#[cfg(test)]
pub(crate) mod harness;
#[cfg(test)]
mod uncapped;

#[cfg(test)]
mod tests {
    use super::harness::{MIB, World, argv_for, backup, copy_of, data, progress};
    use super::*;
    use crate::state::with_suffix;
    use ew_backup::hash::sha256_hex;
    use std::error::Error;

    const PROGRAM_OUTPUT: &str =
        include_str!("../../../packages/contracts/fixtures/backup/program-output.json");

    #[test]
    fn a_copy_whose_rename_fails_removes_its_tmp_and_is_counted_failed()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let source = settings::source(&data());
        world.fs.add_file(&source, b"{}".to_vec());
        let copy = settings::dest_dir(&backup()).join("settings-2026-10-30.json");
        world.fs.fail_on(
            &copy,
            FsError::Io {
                path: copy.clone(),
                code: Some(5),
                msg: "access denied".into(),
            },
        );
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 1);
        assert_eq!(ran.outcome.failed, vec![source.display().to_string()]);
        assert_eq!(world.fs.file(&with_suffix(&copy, ".tmp")), None);
        Ok(())
    }

    #[test]
    fn a_run_whose_stdout_cannot_be_written_exits_1_and_its_backup_done_line_names_exit_1()
    -> Result<(), Box<dyn Error>> {
        let mut world = World::new();
        world.stdout_fails = true;
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 1);
        let done = ran
            .stderr
            .iter()
            .find(|line| line["event"] == "backup.done")
            .ok_or("no backup.done")?;
        assert_eq!(done["exit"], 1, "{done}");
        assert_eq!(done["level"], 50, "{done}");
        Ok(())
    }

    #[test]
    fn one_archive_copy_whose_written_bytes_a_fault_changes_fails_its_read_back_check_is_reported_every_other_file_is_copied_and_the_run_exits_1()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let days = ["2026-10-26", "2026-10-27", "2026-10-28"];
        for day in days {
            world.add_archive("trade2-fetch", day, format!("{day} line\n").into_bytes());
        }
        let broken = world.add_archive("trade2-fetch", "2026-10-29", b"good bytes\n".to_vec());
        world
            .fs
            .corrupt_writes_to(&with_suffix(&copy_of("trade2-fetch", "2026-10-29"), ".tmp"));

        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 1);
        assert_eq!(ran.outcome.failed, vec![broken.display().to_string()]);
        assert_eq!(ran.outcome.copied, 3);
        for day in days {
            let copy = world.fs.file(&copy_of("trade2-fetch", day));
            assert_eq!(copy, Some(format!("{day} line\n").into_bytes()));
        }
        let failed = copy_of("trade2-fetch", "2026-10-29");
        assert_eq!(world.fs.file(&failed), None);
        assert_eq!(world.fs.file(&with_suffix(&failed, ".tmp")), None);
        assert_eq!(ran.stdout, progress(6));
        assert_eq!(ran.pairs().last(), Some(&(50, "backup.done".to_string())));
        Ok(())
    }

    #[test]
    fn three_closed_files_two_equal_size_copies_the_open_day_no_vision_folder_and_no_settings_print_exactly_progress_0_5_to_5_5()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        for day in [
            "2026-10-25",
            "2026-10-26",
            "2026-10-27",
            "2026-10-28",
            "2026-10-29",
        ] {
            world.add_archive("trade2-fetch", day, format!("{day}\n").into_bytes());
        }
        world.add_archive("trade2-fetch", "2026-10-30", b"open day\n".to_vec());
        for day in ["2026-10-25", "2026-10-26"] {
            world.fs.add_file(
                &copy_of("trade2-fetch", day),
                format!("{day}\n").into_bytes(),
            );
        }
        let ran = world.run()?;
        assert_eq!(ran.stdout, progress(5));
        assert_eq!(ran.outcome.exit, 0);
        assert_eq!((ran.outcome.copied, ran.outcome.skipped), (3, 2));
        assert_eq!(world.fs.file(&copy_of("trade2-fetch", "2026-10-30")), None);
        Ok(())
    }

    #[test]
    fn background_mode_then_the_idle_class_are_set_before_the_first_fs_call_and_each_failure_logs_one_line_and_the_run_goes_on()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let ran = world.run()?;
        let at = |name: &str| ran.journal.iter().position(|entry| entry.starts_with(name));
        let idle = at("platform.set_idle_class").ok_or("no idle call")?;
        let background = at("platform.begin_background").ok_or("no background call")?;
        let first_fs = at("fs.").ok_or("no fs call")?;
        assert!(background < idle && idle < first_fs, "{:#?}", ran.journal);
        assert_eq!(
            ran.events().first().map(String::as_str),
            Some("backup.priority")
        );
        assert_eq!(ran.stderr[0]["class"], 64);
        assert_eq!(ran.stderr[0]["background"], true);
        assert_eq!(ran.stderr[0]["memoryPriority"], 1);

        let mut failing = World::new();
        failing.platform = failing
            .platform
            .clone()
            .with_idle_error(5)
            .with_background_error(87);
        let ran = failing.run()?;
        assert_eq!(ran.outcome.exit, 0);
        let pairs = ran.pairs();
        assert_eq!(
            pairs.get(..3),
            Some(
                &[
                    (40, "backup.priority_failed".to_string()),
                    (40, "backup.priority_failed".to_string()),
                    (30, "backup.priority".to_string()),
                ][..]
            )
        );
        assert_eq!(ran.stderr[0]["code"], 87);
        assert_eq!(ran.stderr[1]["code"], 5);
        assert_eq!(ran.stderr[2]["background"], false);
        Ok(())
    }

    #[test]
    fn a_10_mib_cap_over_15_mib_of_1_mib_closed_files_copies_the_10_oldest_archive_files_defers_5_exits_0_and_a_second_run_copies_the_5()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let mut archive_days = Vec::new();
        for (salt, day) in (1u8..).zip(1..=6) {
            let day = format!("2026-10-{day:02}");
            for (stream, offset) in [("ninja", 0u8), ("trade2-fetch", 100)] {
                world.add_archive(stream, &day, vec![salt + offset; MIB]);
                archive_days.push((stream, day.clone()));
            }
        }
        let mut images = Vec::new();
        for salt in 200u8..203 {
            let bytes = vec![salt; MIB];
            let name = format!("{}.png", sha256_hex(&bytes));
            world
                .fs
                .add_file(&vision::source_dir(&data(), Game::Poe2).join(&name), bytes);
            images.push(vision::dest_dir(&backup(), Game::Poe2).join(name));
        }
        let cap = 10 * MIB as u64;

        let first = world.run_with(&argv_for(&backup()), cap)?;
        assert_eq!(first.outcome.exit, 0);
        assert_eq!((first.outcome.copied, first.outcome.deferred), (10, 5));
        archive_days.sort_by(|a, b| (&a.1, a.0).cmp(&(&b.1, b.0)));
        let (oldest, newest) = archive_days.split_at(10);
        assert!(
            oldest
                .iter()
                .all(|(stream, day)| world.fs.file(&copy_of(stream, day)).is_some())
        );
        assert!(
            newest
                .iter()
                .all(|(stream, day)| world.fs.file(&copy_of(stream, day)).is_none())
        );
        assert!(images.iter().all(|image| world.fs.file(image).is_none()));
        let deferred = first
            .stderr
            .iter()
            .find(|line| line["event"] == "backup.deferred")
            .ok_or("no deferred line")?;
        assert_eq!(deferred["count"], 5);
        assert_eq!(deferred["bytes"], 5 * MIB);

        let second = world.run_with(&argv_for(&backup()), cap)?;
        assert_eq!(second.outcome.exit, 0);
        assert_eq!((second.outcome.copied, second.outcome.deferred), (5, 0));
        assert!(
            newest
                .iter()
                .all(|(stream, day)| world.fs.file(&copy_of(stream, day)).is_some())
        );
        assert!(images.iter().all(|image| world.fs.file(image).is_some()));
        Ok(())
    }

    /// The world and arguments of one `program-output.json` case.
    fn scripted(name: &str) -> Result<(World, Vec<String>), Box<dyn Error>> {
        let mut world = World::new();
        let mut argv = argv_for(&backup());
        match name {
            "fresh" => {}
            "copies" => {
                world.add_archive("trade2-fetch", "2026-10-28", b"a\n".to_vec());
                world.add_archive("trade2-fetch", "2026-10-29", b"b\n".to_vec());
                let image = b"image".to_vec();
                let path = vision::source_dir(&data(), Game::Poe2)
                    .join(format!("{}.png", sha256_hex(&image)));
                world.fs.add_file(&path, image);
                world
                    .fs
                    .add_file(&settings::source(&data()), b"{}".to_vec());
            }
            "locked" => world.lock = Err(LockError::Busy),
            "no-source" => world.fs.remove(&state::source(&data(), Game::Poe2))?,
            "bad-args" => argv.push("--verbose".into()),
            "bad-target" => argv = argv_for(&data()),
            "full" => world.platform = world.platform.clone().with_free_bytes(Ok(0)),
            "volume-absent" => argv = argv_for(Path::new(r"Q:\ew-backups")),
            "folder-missing" => world = World::without_backup_dir(),
            "copy-failed" => {
                world.add_archive("trade2-fetch", "2026-10-29", b"bytes\n".to_vec());
                let tmp = with_suffix(&copy_of("trade2-fetch", "2026-10-29"), ".tmp");
                world.fs.corrupt_writes_to(&tmp);
            }
            other => return Err(format!("no script for the case {other}").into()),
        }
        Ok((world, argv))
    }

    #[test]
    fn every_case_of_program_output_json_prints_exactly_its_stdout_lines_its_level_event_pairs_and_its_exit_code()
    -> Result<(), Box<dyn Error>> {
        let fixture: Value = serde_json::from_str(PROGRAM_OUTPUT)?;
        let cases = fixture["cases"].as_array().ok_or("no cases")?;
        assert_eq!(cases.len(), 10);
        for case in cases {
            let name = case["name"].as_str().ok_or("no name")?;
            let (world, argv) = scripted(name)?;
            let ran = world.run_with(&argv, DEFAULT_CAP)?;
            let stdout: Vec<String> = serde_json::from_value(case["stdout"].clone())?;
            let pairs: Vec<(i64, String)> = serde_json::from_value(case["stderr"].clone())?;
            assert_eq!(ran.stdout, stdout, "{name}");
            assert_eq!(ran.pairs(), pairs, "{name}");
            assert_eq!(
                Some(i64::from(ran.outcome.exit)),
                case["exit"].as_i64(),
                "{name}"
            );
        }
        Ok(())
    }

    #[test]
    fn an_absent_volume_exits_2_target_unavailable_before_the_lock_a_missing_folder_is_created_and_a_lock_error_other_than_32_exits_2_target_unavailable()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let ran = world.run_with(&argv_for(Path::new(r"Q:\ew-backups")), DEFAULT_CAP)?;
        assert_eq!(ran.outcome.exit, 2);
        assert_eq!(ran.outcome.reason, Some("backup.target_unavailable"));
        assert!(ran.stdout.is_empty());
        assert!(
            !ran.journal
                .iter()
                .any(|entry| entry.starts_with("lock.hold"))
        );

        let missing = World::without_backup_dir();
        assert_eq!(missing.fs.stat(&backup())?, None);
        let ran = missing.run()?;
        assert_eq!(ran.outcome.exit, 0);
        assert!(missing.fs.stat(&backup())?.is_some_and(|meta| meta.is_dir));
        let lock_at = ran
            .journal
            .iter()
            .position(|entry| entry.starts_with("lock.hold"));
        let mkdir_at = ran
            .journal
            .iter()
            .position(|entry| *entry == format!("fs.mkdirp {}", backup().display()));
        assert!(
            mkdir_at < lock_at && mkdir_at.is_some(),
            "{:#?}",
            ran.journal
        );

        let mut denied = World::new();
        denied.lock = Err(LockError::Unavailable(Some(5)));
        let ran = denied.run()?;
        assert_eq!(ran.outcome.exit, 2);
        assert_eq!(ran.outcome.reason, Some("backup.target_unavailable"));
        let last = ran.stderr.last().ok_or("no line")?;
        assert_eq!(last["event"], "backup.target_unavailable");
        assert_eq!(last["code"], 5);
        assert!(ran.stdout.is_empty());
        Ok(())
    }

    #[test]
    fn a_relative_backup_folder_the_file_system_cannot_resolve_is_refused_not_absolute_before_the_file_system_is_bound()
    -> Result<(), Box<dyn Error>> {
        let mut world = World::new();
        // ERROR_INVALID_NAME: what binding StdFs answers for `back|ups` (M2).
        world.open_error = Some(FsError::Io {
            path: PathBuf::from("back|ups"),
            code: Some(123),
            msg: "invalid name".into(),
        });
        let ran = world.run_with(&argv_for(Path::new("back|ups")), DEFAULT_CAP)?;
        assert_eq!(ran.outcome.exit, 2);
        assert_eq!(ran.outcome.reason, Some("backup.bad_target"));
        let last = ran.stderr.last().ok_or("no line")?;
        assert_eq!(last["rule"], "not-absolute", "{last}");
        assert!(ran.stdout.is_empty());
        Ok(())
    }

    #[test]
    fn a_lock_file_the_guard_refuses_exits_2_target_unavailable_and_is_never_opened()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let lock = backup().join(LOCK_FILE);
        world.fs.fail_on(&lock, FsError::Refused(lock.clone()));
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 2);
        assert_eq!(ran.outcome.reason, Some("backup.target_unavailable"));
        assert!(
            !ran.journal
                .iter()
                .any(|entry| entry.starts_with("lock.hold")),
            "{:#?}",
            ran.journal
        );
        Ok(())
    }

    /// The journal's lock, writes and snapshot calls, and what it reads of the data folder.
    fn touched(journal: &[String]) -> Vec<&str> {
        let kinds = [
            "lock.hold ",
            "fs.mkdirp ",
            "fs.write_new ",
            "fs.rename ",
            "fs.remove ",
            "sqlite.",
            r"fs.stat D:\",
            r"fs.list D:\",
        ];
        journal
            .iter()
            .map(String::as_str)
            .filter(|entry| kinds.iter().any(|kind| entry.starts_with(kind)))
            .collect()
    }

    #[test]
    fn a_poe2_run_over_mem_fs_writes_exactly_the_paths_it_wrote_before_the_game_parameter()
    -> Result<(), Box<dyn Error>> {
        let world = World::without_backup_dir();
        let add = |path: &str, bytes: &[u8]| world.fs.add_file(Path::new(path), bytes.to_vec());
        let image = format!("{}.png", sha256_hex(b"image"));
        add(
            r"D:\ew\data\archive\poe2\trade2-fetch\2026-10-29.jsonl",
            b"line\n",
        );
        add(&format!(r"D:\ew\data\vision\poe2\{image}"), b"image");
        add(r"D:\ew\data\settings.json", b"{}");
        // Day 2 is the one retention drops, the .tmp is a killed run's leftover.
        for day in 1..=8 {
            add(
                &format!(r"E:\ew-backups\poe2\state\state-poe2-2026-10-0{day}.db"),
                b"old",
            );
        }
        add(
            r"E:\ew-backups\poe2\state\state-poe2-2026-10-29.db.tmp",
            b"partial",
        );

        let ran = world.run()?;

        assert_eq!(ran.outcome.exit, 0);
        let expected = [
            r"fs.mkdirp E:\ew-backups",
            r"lock.hold E:\ew-backups\backup.lock",
            r"fs.remove E:\ew-backups\poe2\state\state-poe2-2026-10-29.db.tmp",
            r"fs.stat D:\ew\data\state-poe2.db",
            r"fs.stat D:\ew\data\state-poe2.db-wal",
            r"fs.list D:\ew\data\archive\poe2",
            r"fs.list D:\ew\data\archive\poe2\trade2-fetch",
            r"fs.list D:\ew\data\vision\poe2",
            r"fs.stat D:\ew\data\settings.json",
            r"fs.mkdirp E:\ew-backups\poe2\state",
            r"sqlite.vacuum_into D:\ew\data\state-poe2.db -> E:\ew-backups\poe2\state\state-poe2-2026-10-30.db.tmp",
            r"sqlite.integrity_check E:\ew-backups\poe2\state\state-poe2-2026-10-30.db.tmp",
            r"fs.rename E:\ew-backups\poe2\state\state-poe2-2026-10-30.db.tmp -> E:\ew-backups\poe2\state\state-poe2-2026-10-30.db",
            r"fs.mkdirp E:\ew-backups\poe2\archive\trade2-fetch",
            r"fs.write_new E:\ew-backups\poe2\archive\trade2-fetch\2026-10-29.jsonl.tmp",
            r"fs.rename E:\ew-backups\poe2\archive\trade2-fetch\2026-10-29.jsonl.tmp -> E:\ew-backups\poe2\archive\trade2-fetch\2026-10-29.jsonl",
            r"fs.mkdirp E:\ew-backups\poe2\vision",
            r"fs.write_new E:\ew-backups\poe2\vision\IMAGE.tmp",
            r"fs.rename E:\ew-backups\poe2\vision\IMAGE.tmp -> E:\ew-backups\poe2\vision\IMAGE",
            r"fs.mkdirp E:\ew-backups\settings",
            r"fs.write_new E:\ew-backups\settings\settings-2026-10-30.json.tmp",
            r"fs.rename E:\ew-backups\settings\settings-2026-10-30.json.tmp -> E:\ew-backups\settings\settings-2026-10-30.json",
            r"fs.remove E:\ew-backups\poe2\state\state-poe2-2026-10-02.db",
        ]
        .map(|entry| entry.replace("IMAGE", &image));
        assert_eq!(touched(&ran.journal), expected);
        Ok(())
    }

    #[test]
    fn a_poe1_run_over_mem_fs_locks_reads_writes_and_thins_out_only_poe1_paths_and_copies_no_settings()
    -> Result<(), Box<dyn Error>> {
        let world = World::without_backup_dir();
        let add = |path: &str, bytes: &[u8]| world.fs.add_file(Path::new(path), bytes.to_vec());
        add(
            r"D:\ew\data\archive\poe1\trade-search\2026-10-29.jsonl",
            b"line\n",
        );
        add(
            r"D:\ew\data\archive\poe2\trade2-fetch\2026-10-29.jsonl",
            b"line\n",
        );
        let image = format!("{}.png", sha256_hex(b"poe1 image"));
        add(&format!(r"D:\ew\data\vision\poe1\{image}"), b"poe1 image");
        add(r"D:\ew\data\settings.json", b"{}");
        // Retention of PoE1 drops its own day 2, never PoE2's.
        for game in ["poe1", "poe2"] {
            for day in 1..=8 {
                add(
                    &format!(r"E:\ew-backups\{game}\state\state-{game}-2026-10-0{day}.db"),
                    b"old",
                );
            }
        }

        let ran = world.run_poe1()?;

        assert_eq!(ran.outcome.exit, 0);
        assert_eq!(
            touched(&ran.journal),
            [
                r"fs.mkdirp E:\ew-backups\poe1",
                r"lock.hold E:\ew-backups\poe1\backup.lock",
                r"fs.stat D:\ew\data\state-poe1.db",
                r"fs.stat D:\ew\data\state-poe1.db-wal",
                r"fs.list D:\ew\data\archive\poe1",
                r"fs.list D:\ew\data\archive\poe1\trade-search",
                r"fs.list D:\ew\data\vision\poe1",
                r"fs.mkdirp E:\ew-backups\poe1\state",
                r"sqlite.vacuum_into D:\ew\data\state-poe1.db -> E:\ew-backups\poe1\state\state-poe1-2026-10-30.db.tmp",
                r"sqlite.integrity_check E:\ew-backups\poe1\state\state-poe1-2026-10-30.db.tmp",
                r"fs.rename E:\ew-backups\poe1\state\state-poe1-2026-10-30.db.tmp -> E:\ew-backups\poe1\state\state-poe1-2026-10-30.db",
                r"fs.mkdirp E:\ew-backups\poe1\archive\trade-search",
                r"fs.write_new E:\ew-backups\poe1\archive\trade-search\2026-10-29.jsonl.tmp",
                r"fs.rename E:\ew-backups\poe1\archive\trade-search\2026-10-29.jsonl.tmp -> E:\ew-backups\poe1\archive\trade-search\2026-10-29.jsonl",
                r"fs.mkdirp E:\ew-backups\poe1\vision",
                r"fs.write_new E:\ew-backups\poe1\vision\IMAGE.tmp",
                r"fs.rename E:\ew-backups\poe1\vision\IMAGE.tmp -> E:\ew-backups\poe1\vision\IMAGE",
                r"fs.remove E:\ew-backups\poe1\state\state-poe1-2026-10-02.db",
            ]
            .map(|entry| entry.replace("IMAGE", &image))
        );
        Ok(())
    }
}
