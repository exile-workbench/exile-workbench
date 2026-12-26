//! The program's output (S9 R14, R44): `progress n/m` lines on stdout, JSON lines on stderr.
//!
//! Every event name and every exit-2 reason is written here once. Each progress line is written
//! and flushed before the next step starts: S10 reads them live from a pipe.
use ew_backup::clock::Clock;
use ew_backup::log::{Level, Log};
use serde_json::Value;
use std::io::Write;

/// Why a run did not run (exit 2): the Rust twin of `BACKUP_REASONS` in
/// `packages/contracts/src/backup/program-output.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// The command line is not the three flags (R6).
    BadArgs,
    /// The backup folder breaks a target rule (R43).
    BadTarget,
    /// The backup folder cannot be created or locked (R6, R7).
    TargetUnavailable,
    /// Another run holds the lock (R7).
    Locked,
    /// The state file is missing (R8).
    NoSource,
    /// The backup volume lacks the free bytes (R8).
    Full,
}

impl Reason {
    /// Every reason, in the order of the TS list.
    #[cfg(test)]
    pub const ALL: [Self; 6] = [
        Self::BadArgs,
        Self::BadTarget,
        Self::TargetUnavailable,
        Self::Locked,
        Self::NoSource,
        Self::Full,
    ];

    /// The event name the reason is logged as.
    pub fn name(self) -> &'static str {
        match self {
            Self::BadArgs => "backup.bad_args",
            Self::BadTarget => "backup.bad_target",
            Self::TargetUnavailable => "backup.target_unavailable",
            Self::Locked => "backup.locked",
            Self::NoSource => "backup.no_source",
            Self::Full => "backup.full",
        }
    }

    fn msg(self) -> &'static str {
        match self {
            Self::BadArgs => "bad arguments",
            Self::BadTarget => "the backup folder is refused",
            Self::TargetUnavailable => "the backup folder is unavailable",
            Self::Locked => "another backup holds the lock",
            Self::NoSource => "the state file is missing",
            Self::Full => "the backup volume is too full",
        }
    }
}

/// One stderr event of the program.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Event {
    /// The priority read back after it was set (R37).
    Priority,
    /// A priority call failed: not fatal (R37).
    PriorityFailed,
    /// Leftover tmp files the preflight removed (R8).
    Swept,
    /// A leftover tmp file or folder the preflight could not clear (R8).
    SweepFailed,
    /// Which connection the snapshot ran on (R9).
    SnapshotPath,
    /// The snapshot could not be taken or named (R9).
    SnapshotFailed,
    /// The snapshot failed `integrity_check` and was kept as `.bad-<ts>` (R9).
    IntegrityFailed,
    /// The snapshot passed and holds its day name (R9).
    StateCopied,
    /// One archive day file copied (R10).
    ArchiveCopied,
    /// One vision image copied (R11).
    VisionCopied,
    /// `settings.json` copied (R12).
    SettingsCopied,
    /// One file failed its copy or its check (R10-R12).
    CopyFailed,
    /// Files left for a later run by the cap (R38).
    Deferred,
    /// Retention ran (R13).
    Retention,
    /// Retention could not list or remove a snapshot (R13).
    RetentionFailed,
    /// The run ended: level 30 when every step passed, else 50.
    Done,
    /// The run did not run: exit 2.
    Stopped(Reason),
}

impl Event {
    /// The `event` member of the line.
    pub fn name(self) -> &'static str {
        match self {
            Self::Priority => "backup.priority",
            Self::PriorityFailed => "backup.priority_failed",
            Self::Swept => "backup.swept",
            Self::SweepFailed => "backup.sweep_failed",
            Self::SnapshotPath => "backup.snapshot_path",
            Self::SnapshotFailed => "backup.snapshot_failed",
            Self::IntegrityFailed => "backup.integrity_failed",
            Self::StateCopied => "backup.state_copied",
            Self::ArchiveCopied => "backup.archive_copied",
            Self::VisionCopied => "backup.vision_copied",
            Self::SettingsCopied => "backup.settings_copied",
            Self::CopyFailed => "backup.copy_failed",
            Self::Deferred => "backup.deferred",
            Self::Retention => "backup.retention",
            Self::RetentionFailed => "backup.retention_failed",
            Self::Done => "backup.done",
            Self::Stopped(reason) => reason.name(),
        }
    }

    /// The `msg` member of the line.
    pub fn msg(self) -> &'static str {
        match self {
            Self::Priority => "priority set",
            Self::PriorityFailed => "priority call failed",
            Self::Swept => "leftover tmp files removed",
            Self::SweepFailed => "a leftover tmp file could not be removed",
            Self::SnapshotPath => "snapshot taken",
            Self::SnapshotFailed => "snapshot failed",
            Self::IntegrityFailed => "the snapshot failed its integrity check",
            Self::StateCopied => "state copied",
            Self::ArchiveCopied => "archive file copied",
            Self::VisionCopied => "vision file copied",
            Self::SettingsCopied => "settings copied",
            Self::CopyFailed => "copy failed",
            Self::Deferred => "files deferred to a later run",
            Self::Retention => "retention done",
            Self::RetentionFailed => "retention failed",
            Self::Done => "backup finished",
            Self::Stopped(reason) => reason.msg(),
        }
    }
}

/// The `progress n/m` line, without its line end.
pub fn progress_line(n: u64, m: u64) -> String {
    format!("progress {n}/{m}")
}

/// Both output streams of a run: progress on `stdout`, the log on `log`, its `time` from `clock`.
#[derive(Debug)]
pub struct Output<O: Write, E: Write, C: Clock> {
    stdout: O,
    log: Log<E>,
    clock: C,
    done: u64,
    steps: u64,
    broken: bool,
}

impl<O: Write, E: Write, C: Clock> Output<O, E, C> {
    /// An output over `stdout` (unbuffered by this type) and `log`.
    pub fn new(stdout: O, log: Log<E>, clock: C) -> Self {
        Self {
            stdout,
            log,
            clock,
            done: 0,
            steps: 0,
            broken: false,
        }
    }

    /// Logs `event` at level 30.
    pub fn info(&mut self, event: Event, members: &[(&str, Value)]) {
        self.log(Level::Info, event, members);
    }

    /// Logs `event` at level 40.
    pub fn warn(&mut self, event: Event, members: &[(&str, Value)]) {
        self.log(Level::Warn, event, members);
    }

    /// Logs `event` at level 50.
    pub fn error(&mut self, event: Event, members: &[(&str, Value)]) {
        self.log(Level::Error, event, members);
    }

    /// Logs one line. A failed write is remembered for [`Output::finish`].
    pub fn log(&mut self, level: Level, event: Event, members: &[(&str, Value)]) {
        let written = self
            .log
            .write(&self.clock, level, event.name(), event.msg(), members);
        self.broken |= written.is_err();
    }

    /// Sets the run's step count `m` and prints `progress 0/m`.
    pub fn start(&mut self, steps: u64) {
        self.steps = steps;
        self.done = 0;
        self.print();
    }

    /// One step finished, failed or not: prints `progress n/m`. A step past `m` is a bug of the
    /// caller and prints nothing (the contract forbids `n > m`), marking the output broken.
    pub fn step(&mut self) {
        if self.done >= self.steps {
            self.broken = true;
            return;
        }
        self.done += 1;
        self.print();
    }

    fn print(&mut self) {
        let line = progress_line(self.done, self.steps) + "\n";
        let written = self
            .stdout
            .write_all(line.as_bytes())
            .and_then(|()| self.stdout.flush());
        self.broken |= written.is_err();
    }

    /// Flushes stdout and answers true when every line of the run was written.
    pub fn finish(&mut self) -> bool {
        let flushed = self.stdout.flush();
        !self.broken && flushed.is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::harness::World;
    use std::error::Error;

    const TS_CONTRACT: &str =
        include_str!("../../../packages/contracts/src/backup/program-output.ts");

    #[test]
    fn each_progress_line_is_written_and_flushed_before_the_next_step_starts()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        world.add_archive("trade2-fetch", "2026-10-28", b"a\n".to_vec());
        world.add_archive("trade2-fetch", "2026-10-29", b"b\n".to_vec());
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 0);
        let journal = ran.journal;
        let writes: Vec<usize> = journal
            .iter()
            .enumerate()
            .filter(|(_, entry)| entry.starts_with("stdout.write progress "))
            .map(|(at, _)| at)
            .collect();
        assert_eq!(writes.len(), 5, "{journal:#?}");
        for at in &writes {
            assert_eq!(
                journal.get(at + 1).map(String::as_str),
                Some("stdout.flush"),
                "{journal:#?}"
            );
        }
        // Between two progress lines the next step ran: its file calls come after the flush.
        for pair in writes.windows(2) {
            if let [first, second] = pair {
                let between = journal.get(first + 2..*second).unwrap_or_default();
                assert!(
                    between
                        .iter()
                        .any(|entry| entry.starts_with("fs.") || entry.starts_with("sqlite.")),
                    "{journal:#?}"
                );
            }
        }
        Ok(())
    }

    #[test]
    fn the_reasons_equal_the_ts_backup_reasons_list_in_order() -> Result<(), Box<dyn Error>> {
        let start = TS_CONTRACT
            .find("BACKUP_REASONS = [")
            .ok_or("no BACKUP_REASONS in the TS contract")?;
        let rest = TS_CONTRACT.get(start..).unwrap_or_default();
        let end = rest.find(']').ok_or("no list end")?;
        let list = rest.get(..end).unwrap_or_default();
        let ts: Vec<&str> = list.split('\'').skip(1).step_by(2).collect();
        let rust: Vec<&str> = Reason::ALL.iter().map(|reason| reason.name()).collect();
        assert_eq!(rust, ts);
        Ok(())
    }

    #[test]
    fn progress_lines_match_the_contract_pattern() {
        assert_eq!(progress_line(0, 2), "progress 0/2");
        assert_eq!(progress_line(5, 5), "progress 5/5");
    }
}
