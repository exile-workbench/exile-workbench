//! The fakes of a whole run for every module's tests: `World`, its ports and `Ran`, what one run printed and did.
use super::*;
use crate::output::Output;
use ew_backup::log::Log;
use ew_backup::mem_fs::fake_platform::FakePlatform;
use ew_backup::mem_fs::fake_sqlite::FakeSqlite;
use ew_backup::mem_fs::{FakeClock, Journal, MemFs};
use std::cell::RefCell;
use std::error::Error;
use std::io;
use std::rc::Rc;

/// One UTC day in ms.
pub const DAY_MS: i64 = 86_400_000;
/// 2026-10-30T12:00Z, the test day D.
pub const NOON_D: i64 = 1_793_318_400_000 + 12 * 3_600_000;

/// The test data folder.
pub fn data() -> PathBuf {
    PathBuf::from(r"D:\ew\data")
}

/// The test backup folder.
pub fn backup() -> PathBuf {
    PathBuf::from(r"E:\ew-backups")
}

/// One MiB.
pub const MIB: usize = 1_048_576;

/// The PoE2 copy of `<stream>/<day>.jsonl` in the test backup folder.
pub fn copy_of(stream: &str, day: &str) -> PathBuf {
    archive::dest_root(&backup(), Game::Poe2)
        .join(stream)
        .join(format!("{day}.jsonl"))
}

/// The stdout of a run of `m` steps: `progress 0/m` to `progress m/m`.
pub fn progress(m: u64) -> Vec<String> {
    (0..=m).map(|n| format!("progress {n}/{m}")).collect()
}

/// The arguments of a good run.
pub fn argv_for(backup_dir: &Path) -> Vec<String> {
    vec![
        "--data-dir".into(),
        data().display().to_string(),
        "--backup-dir".into(),
        backup_dir.display().to_string(),
        "--game".into(),
        "poe2".into(),
    ]
}

/// A writer into shared bytes, journaling each write and flush when it has a journal.
#[derive(Debug, Clone, Default)]
pub struct Sink {
    bytes: Rc<RefCell<Vec<u8>>>,
    journal: Option<Journal>,
    /// Every write fails: a closed pipe.
    fails: bool,
}

impl Sink {
    fn text(&self) -> Result<String, Box<dyn Error>> {
        Ok(String::from_utf8(self.bytes.borrow().clone())?)
    }
}

impl Write for Sink {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if self.fails {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        if let Some(journal) = &self.journal {
            let text = String::from_utf8_lossy(buf);
            journal.record(format!("stdout.write {}", text.trim_end()));
        }
        self.bytes.borrow_mut().extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        if let Some(journal) = &self.journal {
            journal.record("stdout.flush");
        }
        Ok(())
    }
}

/// A lock that answers what the test set, journaled as `lock.hold <path>`.
#[derive(Debug, Clone)]
pub struct FakeLocker {
    journal: Journal,
    answer: Result<(), LockError>,
}

impl Locker for FakeLocker {
    type Held = ();

    fn hold(&self, path: &Path) -> Result<(), LockError> {
        self.journal.record(format!("lock.hold {}", path.display()));
        self.answer
    }
}

/// The fakes one or more runs share.
#[derive(Debug)]
pub struct World {
    pub fs: MemFs,
    pub clock: FakeClock,
    pub journal: Journal,
    pub platform: FakePlatform,
    pub sqlite: FakeSqlite,
    pub lock: Result<(), LockError>,
    /// Every stdout write fails.
    pub stdout_fails: bool,
    /// What binding the file system to the two folders answers instead of `fs`, as
    /// `StdFs::new` does for a path it cannot resolve.
    pub open_error: Option<FsError>,
}

/// What one run printed and did.
#[derive(Debug)]
pub struct Ran {
    pub outcome: Outcome,
    pub stdout: Vec<String>,
    pub stderr: Vec<Value>,
    pub journal: Vec<String>,
}

impl Ran {
    /// The stderr events in order.
    pub fn events(&self) -> Vec<String> {
        self.stderr
            .iter()
            .map(|line| line["event"].as_str().unwrap_or_default().to_string())
            .collect()
    }

    /// The stderr `[level, event]` pairs in order.
    pub fn pairs(&self) -> Vec<(i64, String)> {
        self.stderr
            .iter()
            .map(|line| {
                let level = line["level"].as_i64().unwrap_or_default();
                (
                    level,
                    line["event"].as_str().unwrap_or_default().to_string(),
                )
            })
            .collect()
    }
}

impl World {
    /// A data folder holding `state-poe2.db` and the volume `E:\`, no backup folder.
    pub fn without_backup_dir() -> Self {
        let journal = Journal::new();
        let clock = FakeClock::new(0, NOON_D);
        let fs = MemFs::new()
            .with_clock(clock.clone())
            .with_journal(journal.clone());
        fs.add_file(&state::source(&data(), Game::Poe2), b"state".to_vec());
        fs.add_volume(Path::new(r"E:\"));
        let platform = FakePlatform::new().with_journal(journal.clone());
        let sqlite = FakeSqlite::new(fs.clone());
        Self {
            fs,
            clock,
            journal,
            platform,
            sqlite,
            lock: Ok(()),
            stdout_fails: false,
            open_error: None,
        }
    }

    /// [`World::without_backup_dir`] with the backup folder made.
    pub fn new() -> Self {
        let world = Self::without_backup_dir();
        world.fs.add_dir(&backup());
        world
    }

    /// Adds the day file `<day>.jsonl` of `stream` and answers its path.
    pub fn add_archive(&self, stream: &str, day: &str, bytes: Vec<u8>) -> PathBuf {
        let path = archive::source_root(&data(), Game::Poe2)
            .join(stream)
            .join(format!("{day}.jsonl"));
        self.fs.add_file(&path, bytes);
        path
    }

    /// A run with the good arguments and the default cap.
    pub fn run(&self) -> Result<Ran, Box<dyn Error>> {
        self.run_with(&argv_for(&backup()), DEFAULT_CAP)
    }

    /// A PoE1 run beside the PoE2 files: it adds `state-poe1.db` and runs with the default cap.
    pub fn run_poe1(&self) -> Result<Ran, Box<dyn Error>> {
        self.fs
            .add_file(&state::source(&data(), Game::Poe1), b"state 1".to_vec());
        let mut argv = argv_for(&backup());
        argv.pop();
        argv.push("poe1".into());
        self.run_with(&argv, DEFAULT_CAP)
    }

    /// A run with `argv` and `cap`. Every stderr line must be one JSON object with the four
    /// members.
    pub fn run_with(&self, argv: &[String], cap: u64) -> Result<Ran, Box<dyn Error>> {
        let stdout = Sink {
            bytes: Rc::default(),
            journal: Some(self.journal.clone()),
            fails: self.stdout_fails,
        };
        let stderr = Sink::default();
        let ports = Ports {
            platform: self.platform.clone(),
            clock: self.clock.clone(),
            sqlite: self.sqlite.clone(),
            locker: FakeLocker {
                journal: self.journal.clone(),
                answer: self.lock,
            },
            out: Output::new(stdout.clone(), Log::new(stderr.clone()), self.clock.clone()),
        };
        let fs = self.fs.clone();
        let open_error = self.open_error.clone();
        let outcome = run(ports, argv.iter().map(OsString::from), cap, move |_, _| {
            open_error.map_or(Ok(fs), Err)
        });
        let mut lines = Vec::new();
        for text in stderr.text()?.lines() {
            let line: Value = serde_json::from_str(text)?;
            for member in ["level", "time", "event", "msg"] {
                if line.get(member).is_none() {
                    return Err(format!("{text} lacks {member}").into());
                }
            }
            lines.push(line);
        }
        Ok(Ran {
            outcome,
            stdout: stdout.text()?.lines().map(str::to_string).collect(),
            stderr: lines,
            journal: self.journal.entries(),
        })
    }
}
