//! What the program tests share (S9 Task 28): a temp data folder and the built binary as a
//! windowless child that every wait bounds by a deadline.
use rusqlite::Connection;
use serde_json::Value;
use std::collections::BTreeMap;
use std::error::Error;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime};

/// A test or helper result.
pub type TestResult<T = ()> = Result<T, Box<dyn Error>>;

/// `CREATE_NO_WINDOW`: no child opens a console window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// How often a wait looks at the child again.
const POLL: Duration = Duration::from_millis(10);
/// The wait for a killed child to end.
const KILL_WAIT: Duration = Duration::from_secs(10);
/// A closed archive day: any day before today's UTC date is closed (R10).
pub const CLOSED_DAY: &str = "2020-01-02";
/// The archive stream the tests write.
const STREAM: &str = "trade2-fetch";

/// A temp root holding `data\` and the path of a backup folder `backups\` beside it, both
/// removed with the root.
#[derive(Debug)]
pub struct Folder {
    root: tempfile::TempDir,
    /// The data folder.
    pub data: PathBuf,
    /// The backup folder, absent until a run makes it.
    pub backup: PathBuf,
}

impl Folder {
    /// The folder, with `data\state-poe2.db` in WAL mode holding five rows in committed WAL
    /// frames, and the connection that holds it open (drop it to checkpoint and close).
    pub fn new() -> TestResult<(Self, Connection)> {
        let root = tempfile::tempdir()?;
        let data = root.path().join("data");
        std::fs::create_dir(&data)?;
        let holder = Connection::open(data.join("state-poe2.db"))?;
        let mode: String = holder.query_row("PRAGMA journal_mode = wal", [], |row| row.get(0))?;
        if mode != "wal" {
            return Err(format!("journal_mode is {mode}").into());
        }
        holder.pragma_update(None, "wal_autocheckpoint", 0)?;
        holder.execute_batch(
            "CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL) STRICT;
             INSERT INTO t (v) VALUES ('a'), ('b'), ('c'), ('d'), ('e');",
        )?;
        let backup = root.path().join("backups");
        Ok((Self { root, data, backup }, holder))
    }

    /// The temp root: the data folder's parent.
    pub fn root(&self) -> &Path {
        self.root.path()
    }

    /// Writes the archive day file `<day>.jsonl` and answers its path.
    pub fn add_archive(&self, day: &str, bytes: &[u8]) -> TestResult<PathBuf> {
        let dir = self.data.join("archive").join("poe2").join(STREAM);
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{day}.jsonl"));
        std::fs::write(&path, bytes)?;
        Ok(path)
    }

    /// Where a run copies the archive file `source`.
    pub fn archive_copy(&self, source: &Path) -> TestResult<PathBuf> {
        let name = source.file_name().ok_or("an archive file has a name")?;
        Ok(self
            .backup
            .join("poe2")
            .join("archive")
            .join(STREAM)
            .join(name))
    }

    /// Writes the vision image `<sha256>.png` and answers its path.
    pub fn add_vision(&self, bytes: &[u8]) -> TestResult<PathBuf> {
        let dir = self.data.join("vision").join("poe2");
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{}.png", ew_backup::hash::sha256_hex(bytes)));
        std::fs::write(&path, bytes)?;
        Ok(path)
    }

    /// The arguments of a good run into `backup_dir`.
    pub fn argv(&self, backup_dir: &Path) -> Vec<OsString> {
        vec![
            "--data-dir".into(),
            self.data.clone().into(),
            "--backup-dir".into(),
            backup_dir.into(),
            "--game".into(),
            "poe2".into(),
        ]
    }
}

/// Each file and folder under a folder by its relative path: size (0 for a folder) and mtime.
pub type Listing = BTreeMap<PathBuf, (u64, SystemTime)>;

/// Lists `dir` recursively. A junction or symlink is listed, never entered.
pub fn listing(dir: &Path) -> TestResult<Listing> {
    let mut found = Listing::new();
    let mut open = vec![dir.to_path_buf()];
    while let Some(folder) = open.pop() {
        for entry in std::fs::read_dir(&folder)? {
            let entry = entry?;
            let path = entry.path();
            let kind = entry.file_type()?;
            let meta = std::fs::symlink_metadata(&path)?;
            let len = if kind.is_file() { meta.len() } else { 0 };
            found.insert(
                path.strip_prefix(dir)?.to_path_buf(),
                (len, meta.modified()?),
            );
            if kind.is_dir() && !kind.is_symlink() {
                open.push(path);
            }
        }
    }
    Ok(found)
}

/// The sha256 of a file as lower-case hex.
pub fn sha256_of(path: &Path) -> TestResult<String> {
    Ok(ew_backup::hash::sha256_hex(&std::fs::read(path)?))
}

/// Waits for `child` until `deadline`; past it the child is killed through its own handle and
/// the wait fails.
fn wait_until(child: &mut Child, deadline: Duration) -> TestResult<ExitStatus> {
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(status);
        }
        if start.elapsed() >= deadline {
            child.kill()?;
            let _ = wait_killed(child);
            return Err(format!("the child ran past its {deadline:?} deadline").into());
        }
        thread::sleep(POLL);
    }
}

/// Waits for a killed child to end, at most [`KILL_WAIT`].
fn wait_killed(child: &mut Child) -> TestResult<ExitStatus> {
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(status);
        }
        if start.elapsed() >= KILL_WAIT {
            return Err("a killed child did not end".into());
        }
        thread::sleep(POLL);
    }
}

/// A junction `link` to `target` made by `cmd /c mklink /J`, removed when dropped.
#[derive(Debug)]
pub struct Junction(PathBuf);

impl Junction {
    /// Makes the junction.
    pub fn new(link: &Path, target: &Path) -> TestResult<Self> {
        let mut child = Command::new("cmd")
            .args([
                OsString::from("/c"),
                "mklink".into(),
                "/J".into(),
                link.into(),
                target.into(),
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
        let status = wait_until(&mut child, Duration::from_secs(30))?;
        let junction = Self(link.to_path_buf());
        if !status.success() || !std::fs::symlink_metadata(link)?.file_type().is_symlink() {
            return Err(format!("mklink /J answered {status}").into());
        }
        Ok(junction)
    }
}

impl Drop for Junction {
    fn drop(&mut self) {
        // Removes the link only: its target stays.
        let _ = std::fs::remove_dir(&self.0);
    }
}

/// What a finished run printed.
#[derive(Debug)]
pub struct Ran {
    /// The exit code.
    pub code: Option<i32>,
    /// The stdout lines.
    pub stdout: Vec<String>,
    /// The stderr lines, each one JSON object.
    pub stderr: Vec<Value>,
    /// From the spawn to the exit, as polled.
    pub elapsed: Duration,
}

impl Ran {
    /// The stderr `event` members in order.
    pub fn events(&self) -> Vec<&str> {
        self.stderr
            .iter()
            .filter_map(|line| line["event"].as_str())
            .collect()
    }

    /// The first stderr line of `event`.
    pub fn event(&self, event: &str) -> Option<&Value> {
        self.stderr
            .iter()
            .find(|line| line["event"].as_str() == Some(event))
    }

    /// True when stdout holds a `progress` line.
    pub fn printed_progress(&self) -> bool {
        self.stdout.iter().any(|line| line.starts_with("progress"))
    }
}

/// The built `ew-backup` running as a child, stdout read line by line as it comes. Dropped
/// while alive, it is killed through its own handle.
#[derive(Debug)]
pub struct Running {
    child: Child,
    started: Instant,
    lines: Receiver<String>,
    stdout: Vec<String>,
    stderr: Option<JoinHandle<String>>,
}

impl Running {
    /// Starts the binary with `argv` in `cwd`, windowless.
    pub fn start(argv: &[OsString], cwd: &Path) -> TestResult<Self> {
        let mut child = Command::new(env!("CARGO_BIN_EXE_ew-backup"))
            .args(argv)
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
        let started = Instant::now();
        let out = child.stdout.take().ok_or("no stdout pipe")?;
        let err = child.stderr.take().ok_or("no stderr pipe")?;
        let (send, lines) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(out).lines() {
                let Ok(line) = line else { break };
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        let stderr = thread::spawn(move || {
            let mut text = String::new();
            let _ = BufReader::new(err).read_to_string(&mut text);
            text
        });
        Ok(Self {
            child,
            started,
            lines,
            stdout: Vec::new(),
            stderr: Some(stderr),
        })
    }

    /// Reads stdout until a line starting with `prefix`, within `deadline`.
    pub fn wait_for_line(&mut self, prefix: &str, deadline: Duration) -> TestResult<String> {
        let start = Instant::now();
        loop {
            let left = deadline.saturating_sub(start.elapsed());
            let line = self
                .lines
                .recv_timeout(left)
                .map_err(|error| format!("no stdout line {prefix:?} ({error})"))?;
            self.stdout.push(line.clone());
            if line.starts_with(prefix) {
                return Ok(line);
            }
        }
    }

    /// True while the child runs.
    pub fn alive(&mut self) -> TestResult<bool> {
        Ok(self.child.try_wait()?.is_none())
    }

    /// Kills the child through its own handle and waits for it to end.
    pub fn kill(&mut self) -> TestResult<ExitStatus> {
        self.child.kill()?;
        wait_killed(&mut self.child)
    }

    /// Waits for the exit within `deadline` and collects both streams.
    pub fn finish(&mut self, deadline: Duration) -> TestResult<Ran> {
        let status = wait_until(&mut self.child, deadline)?;
        let elapsed = self.started.elapsed();
        // The pipe closed with the child: the reader ends and the channel disconnects.
        while let Ok(line) = self.lines.recv_timeout(KILL_WAIT) {
            self.stdout.push(line);
        }
        let text = self
            .stderr
            .take()
            .ok_or("stderr already read")?
            .join()
            .map_err(|_| "the stderr reader panicked")?;
        let stderr = text
            .lines()
            .filter(|line| !line.is_empty())
            .map(|line| {
                serde_json::from_str::<Value>(line)
                    .map_err(|error| format!("stderr line {line:?} is not JSON: {error}"))
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Ran {
            code: status.code(),
            stdout: std::mem::take(&mut self.stdout),
            stderr,
            elapsed,
        })
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            let _ = self.child.kill();
            let _ = wait_killed(&mut self.child);
        }
    }
}

/// Runs the binary once with `argv` in `cwd` and waits at most `deadline`.
pub fn run(argv: &[OsString], cwd: &Path, deadline: Duration) -> TestResult<Ran> {
    Running::start(argv, cwd)?.finish(deadline)
}

/// Asserts an exit-2 run that printed `event` and no progress line.
pub fn assert_stopped(ran: &Ran, event: &str) {
    assert_eq!(ran.code, Some(2), "{ran:#?}");
    assert!(ran.events().contains(&event), "{ran:#?}");
    assert!(!ran.printed_progress(), "{ran:#?}");
}

/// `PRAGMA integrity_check` of a state copy, read-only.
pub fn integrity_ok(path: &Path) -> TestResult<bool> {
    let connection = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let answer: String = connection.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    Ok(answer == "ok")
}
