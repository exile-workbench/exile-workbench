//! Test doubles of every port: [`MemFs`], [`FakeClock`], `fake_platform::FakePlatform` and `fake_sqlite::FakeSqlite`,
//! which can share one [`Journal`] of calls.
//!
//! They are plain public items, not `cfg(test)`: the binary's unit tests link the library as it
//! is built for them, without its test configuration. Nothing in the program uses them.
use crate::clock::Clock;
use crate::fs::{Entry, FileId, FileWriter, Fs, FsError, Meta};
use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};
use std::rc::Rc;

/// Test double: the ordered calls of the doubles that share it, as `"<port>.<call> <args>"`.
#[derive(Debug, Clone, Default)]
pub struct Journal {
    entries: Rc<RefCell<Vec<String>>>,
}

impl Journal {
    /// An empty journal.
    pub fn new() -> Self {
        Self::default()
    }

    /// Appends one call.
    pub fn record(&self, entry: impl Into<String>) {
        self.entries.borrow_mut().push(entry.into());
    }

    /// Every call so far, oldest first.
    pub fn entries(&self) -> Vec<String> {
        self.entries.borrow().clone()
    }
}

/// Test double of [`Clock`]: time moves only when the test says so, and
/// [`Clock::sleep_ms`] moves monotonic time alone. Clones share one time.
#[derive(Debug, Clone, Default)]
pub struct FakeClock {
    mono: Rc<Cell<u64>>,
    wall: Rc<Cell<i64>>,
    sleeps: Rc<RefCell<Vec<u64>>>,
}

impl FakeClock {
    /// A clock at monotonic `mono_ms` and wall clock `wall_ms`.
    pub fn new(mono_ms: u64, wall_ms: i64) -> Self {
        Self {
            mono: Rc::new(Cell::new(mono_ms)),
            wall: Rc::new(Cell::new(wall_ms)),
            ..Self::default()
        }
    }

    /// Sets the wall clock alone, as a time sync would.
    pub fn set_wall_ms(&self, wall_ms: i64) {
        self.wall.set(wall_ms);
    }

    /// Lets `ms` pass on both clocks.
    pub fn advance_ms(&self, ms: u64) {
        self.mono.set(self.mono.get() + ms);
        self.wall
            .set(self.wall.get() + i64::try_from(ms).unwrap_or(i64::MAX));
    }

    /// Every sleep asked for, oldest first.
    pub fn sleeps(&self) -> Vec<u64> {
        self.sleeps.borrow().clone()
    }
}

impl Clock for FakeClock {
    fn mono_ms(&self) -> u64 {
        self.mono.get()
    }

    fn wall_ms(&self) -> i64 {
        self.wall.get()
    }

    fn sleep_ms(&self, ms: u64) {
        self.sleeps.borrow_mut().push(ms);
        self.mono.set(self.mono.get() + ms);
    }
}

/// A read or a write, in [`MemFs::io_log`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IoKind {
    /// [`Fs::read_chunk`].
    Read,
    /// [`FileWriter::write_chunk`].
    Write,
}

/// One read or write [`MemFs`] served.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IoOp {
    /// Read or write.
    pub kind: IoKind,
    /// The file.
    pub path: PathBuf,
    /// The bytes asked for (the buffer's length, or the bytes handed to a write).
    pub requested: usize,
    /// The bytes moved.
    pub bytes: usize,
    /// The fake monotonic time of the call, 0 without a clock.
    pub mono_ms: u64,
}

#[derive(Debug, Default)]
struct MemState {
    volumes: BTreeSet<PathBuf>,
    dirs: BTreeSet<PathBuf>,
    files: BTreeMap<PathBuf, Vec<u8>>,
    junctions: BTreeMap<PathBuf, PathBuf>,
    aliases: BTreeMap<PathBuf, PathBuf>,
    /// Each volume root's serial, numbered from 1 in the order first asked.
    serials: BTreeMap<PathBuf, u32>,
    /// Each path's identity: its volume's serial, and an index counted per volume, so two
    /// volumes hand out the same indexes as real ones do.
    ids: BTreeMap<PathBuf, FileId>,
    corrupt: BTreeSet<PathBuf>,
    faults: BTreeMap<PathBuf, FsError>,
    io_log: Vec<IoOp>,
}

impl MemState {
    fn is_dir(&self, path: &Path) -> bool {
        self.dirs.contains(path) || self.volumes.contains(path)
    }

    fn add_dir(&mut self, dir: &Path) {
        self.volumes.insert(volume_of(dir));
        for ancestor in dir.ancestors() {
            if ancestor.parent().is_some() && !self.volumes.contains(ancestor) {
                self.dirs.insert(ancestor.to_path_buf());
            }
        }
    }
}

/// The volume root of `path`: `D:\` or `\\host\share\`.
fn volume_of(path: &Path) -> PathBuf {
    path.components()
        .take_while(|part| matches!(part, Component::Prefix(_) | Component::RootDir))
        .collect()
}

/// Test double of [`Fs`]: files in memory, with a call journal, an I/O log on an optional
/// [`FakeClock`], junctions for [`Fs::canonicalize`], and faults. A path's volume exists once the
/// test adds a folder or file on it, or the volume itself. Clones share the same files.
#[derive(Debug, Clone, Default)]
pub struct MemFs {
    state: Rc<RefCell<MemState>>,
    clock: Option<FakeClock>,
    journal: Journal,
}

impl MemFs {
    /// An empty file system: no volume, no file.
    pub fn new() -> Self {
        Self::default()
    }

    /// Stamps every [`IoOp`] with `clock`'s monotonic time.
    pub fn with_clock(mut self, clock: FakeClock) -> Self {
        self.clock = Some(clock);
        self
    }

    /// Records every call into `journal`.
    pub fn with_journal(mut self, journal: Journal) -> Self {
        self.journal = journal;
        self
    }

    /// The journal this file system records into.
    pub fn journal(&self) -> Journal {
        self.journal.clone()
    }

    /// Adds the volume `root` (`D:\`), with nothing on it.
    pub fn add_volume(&self, root: &Path) {
        self.state.borrow_mut().volumes.insert(root.to_path_buf());
    }

    /// Adds the folder `dir` and its parents.
    pub fn add_dir(&self, dir: &Path) {
        self.state.borrow_mut().add_dir(dir);
    }

    /// Adds or replaces the file `path` holding `bytes`, and its parents.
    pub fn add_file(&self, path: &Path, bytes: Vec<u8>) {
        let mut state = self.state.borrow_mut();
        if let Some(parent) = path.parent() {
            state.add_dir(parent);
        }
        state.files.insert(path.to_path_buf(), bytes);
    }

    /// Makes [`Fs::canonicalize`] resolve paths under `link` to the same paths under `target`.
    pub fn add_junction(&self, link: &Path, target: &Path) {
        self.state
            .borrow_mut()
            .junctions
            .insert(link.to_path_buf(), target.to_path_buf());
    }

    /// Makes [`Fs::identity`] read paths under `alias` as the same paths under `target`, while
    /// [`Fs::canonicalize`] keeps the alias: a UNC loopback share (`\\localhost\C$\...`).
    pub fn add_alias(&self, alias: &Path, target: &Path) {
        self.state
            .borrow_mut()
            .aliases
            .insert(alias.to_path_buf(), target.to_path_buf());
    }

    /// Flips the first byte of every chunk written to `path`: a disk that corrupts a write.
    pub fn corrupt_writes_to(&self, path: &Path) {
        self.state.borrow_mut().corrupt.insert(path.to_path_buf());
    }

    /// Makes every call on `path` (and every write to it) answer `error`.
    pub fn fail_on(&self, path: &Path, error: FsError) {
        self.state
            .borrow_mut()
            .faults
            .insert(path.to_path_buf(), error);
    }

    /// The bytes of the file `path`, `None` when there is none.
    pub fn file(&self, path: &Path) -> Option<Vec<u8>> {
        self.state.borrow().files.get(path).cloned()
    }

    /// Every read and write so far, oldest first.
    pub fn io_log(&self) -> Vec<IoOp> {
        self.state.borrow().io_log.clone()
    }

    fn mono_ms(&self) -> u64 {
        self.clock.as_ref().map_or(0, Clock::mono_ms)
    }

    /// Journals the call, then answers the fault set on `path`, if any.
    fn enter(&self, call: &str, path: &Path) -> Result<(), FsError> {
        self.journal.record(format!("fs.{call} {}", path.display()));
        self.fault(path)
    }

    fn fault(&self, path: &Path) -> Result<(), FsError> {
        self.state
            .borrow()
            .faults
            .get(path)
            .cloned()
            .map_or(Ok(()), Err)
    }
}

/// The writer of [`MemFs::write_new`].
#[derive(Debug)]
pub struct MemWriter {
    fs: MemFs,
    path: PathBuf,
}

impl FileWriter for MemWriter {
    fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), FsError> {
        self.fs.fault(&self.path)?;
        let mono_ms = self.fs.mono_ms();
        let mut state = self.fs.state.borrow_mut();
        let mut written = bytes.to_vec();
        if state.corrupt.contains(&self.path)
            && let Some(first) = written.first_mut()
        {
            *first ^= 0xff;
        }
        let file = state
            .files
            .get_mut(&self.path)
            .ok_or_else(|| FsError::NotFound(self.path.clone()))?;
        file.extend_from_slice(&written);
        let op = IoOp {
            kind: IoKind::Write,
            path: self.path.clone(),
            requested: bytes.len(),
            bytes: bytes.len(),
            mono_ms,
        };
        state.io_log.push(op);
        Ok(())
    }

    fn fsync(&mut self) -> Result<(), FsError> {
        self.fs.enter("fsync", &self.path)
    }
}

impl Fs for MemFs {
    type Writer = MemWriter;

    fn stat(&self, path: &Path) -> Result<Option<Meta>, FsError> {
        self.enter("stat", path)?;
        let state = self.state.borrow();
        if let Some(bytes) = state.files.get(path) {
            Ok(Some(Meta {
                len: bytes.len() as u64,
                is_dir: false,
            }))
        } else if state.is_dir(path) {
            Ok(Some(Meta {
                len: 0,
                is_dir: true,
            }))
        } else {
            Ok(None)
        }
    }

    fn list(&self, dir: &Path) -> Result<Vec<Entry>, FsError> {
        self.enter("list", dir)?;
        let state = self.state.borrow();
        if !state.is_dir(dir) {
            return Err(FsError::NotFound(dir.to_path_buf()));
        }
        let child = |path: &Path| path.parent() == Some(dir);
        let dirs = state
            .dirs
            .iter()
            .filter(|path| child(path))
            .map(|path| Entry {
                path: path.clone(),
                meta: Meta {
                    len: 0,
                    is_dir: true,
                },
            });
        let files = state
            .files
            .iter()
            .filter(|(path, _)| child(path))
            .map(|(path, bytes)| Entry {
                path: path.clone(),
                meta: Meta {
                    len: bytes.len() as u64,
                    is_dir: false,
                },
            });
        let mut entries: Vec<Entry> = dirs.chain(files).collect();
        entries.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(entries)
    }

    fn list_files_deep(&self, dir: &Path) -> Result<Vec<PathBuf>, FsError> {
        self.enter("list_files_deep", dir)?;
        let state = self.state.borrow();
        if !state.is_dir(dir) {
            return Err(FsError::NotFound(dir.to_path_buf()));
        }
        Ok(state
            .files
            .keys()
            .filter(|path| path.starts_with(dir) && path.as_path() != dir)
            .cloned()
            .collect())
    }

    fn read_chunk(&self, path: &Path, offset: u64, buf: &mut [u8]) -> Result<usize, FsError> {
        self.enter("read_chunk", path)?;
        let mono_ms = self.mono_ms();
        let mut state = self.state.borrow_mut();
        let bytes = state
            .files
            .get(path)
            .ok_or_else(|| FsError::NotFound(path.to_path_buf()))?;
        let start = usize::try_from(offset).map_or(bytes.len(), |offset| offset.min(bytes.len()));
        let rest = bytes.get(start..).unwrap_or_default();
        let n = rest.len().min(buf.len());
        if let (Some(into), Some(from)) = (buf.get_mut(..n), rest.get(..n)) {
            into.copy_from_slice(from);
        }
        let op = IoOp {
            kind: IoKind::Read,
            path: path.to_path_buf(),
            requested: buf.len(),
            bytes: n,
            mono_ms,
        };
        state.io_log.push(op);
        Ok(n)
    }

    fn write_new(&self, path: &Path) -> Result<MemWriter, FsError> {
        self.enter("write_new", path)?;
        let mut state = self.state.borrow_mut();
        if state.files.contains_key(path) || state.is_dir(path) {
            return Err(FsError::Exists(path.to_path_buf()));
        }
        let parent = path.parent().unwrap_or(path);
        if !state.is_dir(parent) {
            return Err(FsError::NotFound(parent.to_path_buf()));
        }
        state.files.insert(path.to_path_buf(), Vec::new());
        Ok(MemWriter {
            fs: self.clone(),
            path: path.to_path_buf(),
        })
    }

    fn rename(&self, from: &Path, to: &Path) -> Result<(), FsError> {
        self.journal
            .record(format!("fs.rename {} -> {}", from.display(), to.display()));
        self.fault(from)?;
        self.fault(to)?;
        let mut state = self.state.borrow_mut();
        if state.is_dir(to) {
            return Err(FsError::Exists(to.to_path_buf()));
        }
        let parent = to.parent().unwrap_or(to);
        if !state.is_dir(parent) {
            return Err(FsError::NotFound(parent.to_path_buf()));
        }
        let bytes = state
            .files
            .remove(from)
            .ok_or_else(|| FsError::NotFound(from.to_path_buf()))?;
        state.files.insert(to.to_path_buf(), bytes);
        Ok(())
    }

    fn remove(&self, path: &Path) -> Result<(), FsError> {
        self.enter("remove", path)?;
        let removed = self.state.borrow_mut().files.remove(path);
        removed
            .map(drop)
            .ok_or_else(|| FsError::NotFound(path.to_path_buf()))
    }

    fn mkdirp(&self, dir: &Path) -> Result<(), FsError> {
        self.enter("mkdirp", dir)?;
        let mut state = self.state.borrow_mut();
        let volume = volume_of(dir);
        if !state.volumes.contains(&volume) {
            return Err(FsError::NotFound(volume));
        }
        if let Some(file) = dir
            .ancestors()
            .find(|ancestor| state.files.contains_key(*ancestor))
        {
            return Err(FsError::Exists(file.to_path_buf()));
        }
        state.add_dir(dir);
        Ok(())
    }

    fn admit_read(&self, path: &Path) -> Result<(), FsError> {
        self.enter("admit_read", path)
    }

    fn admit_write(&self, path: &Path) -> Result<(), FsError> {
        self.enter("admit_write", path)
    }

    fn canonicalize(&self, path: &Path) -> Result<PathBuf, FsError> {
        self.enter("canonicalize", path)?;
        Ok(resolve(&self.state.borrow().junctions, path))
    }

    fn identity(&self, path: &Path) -> Result<Option<FileId>, FsError> {
        self.enter("identity", path)?;
        let mut state = self.state.borrow_mut();
        let real = resolve(&state.junctions, &resolve(&state.aliases, path));
        if !state.is_dir(&real) && !state.files.contains_key(&real) {
            return Ok(None);
        }
        if let Some(id) = state.ids.get(&real) {
            return Ok(Some(*id));
        }
        let next_serial = u32::try_from(state.serials.len())
            .unwrap_or(u32::MAX)
            .saturating_add(1);
        let volume = *state.serials.entry(volume_of(&real)).or_insert(next_serial);
        let index = state.ids.values().filter(|id| id.volume == volume).count() as u64 + 1;
        let id = FileId { volume, index };
        state.ids.insert(real, id);
        Ok(Some(id))
    }
}

/// `path` with its longest prefix found in `links` replaced by that link's target.
fn resolve(links: &BTreeMap<PathBuf, PathBuf>, path: &Path) -> PathBuf {
    let link = links
        .iter()
        .filter(|(link, _)| path.starts_with(link))
        .max_by_key(|(link, _)| link.components().count());
    match link {
        Some((link, target)) => target.join(path.strip_prefix(link).unwrap_or(Path::new(""))),
        None => path.to_path_buf(),
    }
}

pub mod fake_platform;
pub mod fake_sqlite;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mem_fs::fake_platform::FakePlatform;
    use crate::mem_fs::fake_sqlite::FakeSqlite;
    use crate::platform::Platform;
    use crate::sqlite::{SnapshotPath, Sqlite, SqliteError};
    use std::error::Error;

    #[test]
    fn the_doubles_share_one_journal_map_junctions_and_refuse_an_unknown_volume()
    -> Result<(), Box<dyn Error>> {
        let journal = Journal::new();
        let fs = MemFs::new().with_journal(journal.clone());
        let platform = FakePlatform::new().with_journal(journal.clone());
        fs.add_dir(Path::new(r"D:\ew\data"));
        fs.add_junction(Path::new(r"D:\link"), Path::new(r"D:\ew"));

        platform
            .set_idle_class()
            .map_err(|code| format!("code {code}"))?;
        assert_eq!(
            fs.canonicalize(Path::new(r"D:\link\data\x"))?,
            PathBuf::from(r"D:\ew\data\x")
        );
        assert!(matches!(
            fs.mkdirp(Path::new(r"Q:\Backups")),
            Err(FsError::NotFound(_))
        ));
        fs.mkdirp(Path::new(r"D:\Backups\poe2"))?;
        assert!(
            fs.stat(Path::new(r"D:\Backups"))?
                .is_some_and(|meta| meta.is_dir)
        );
        assert_eq!(
            journal.entries(),
            vec![
                "platform.set_idle_class".to_string(),
                r"fs.canonicalize D:\link\data\x".to_string(),
                r"fs.mkdirp Q:\Backups".to_string(),
                r"fs.mkdirp D:\Backups\poe2".to_string(),
                r"fs.stat D:\Backups".to_string(),
            ]
        );
        Ok(())
    }

    #[test]
    fn the_fake_sqlite_copies_the_source_bytes_and_refuses_an_existing_dest()
    -> Result<(), Box<dyn Error>> {
        let fs = MemFs::new();
        let source = Path::new(r"D:\ew\data\state-poe2.db");
        fs.add_file(source, b"db".to_vec());
        fs.add_dir(Path::new(r"E:\Backups\poe2\state"));
        let sqlite = FakeSqlite::new(fs.clone()).with_path(SnapshotPath::Fallback);
        let dest = Path::new(r"E:\Backups\poe2\state\state-poe2-2026-10-30.db.tmp");
        assert_eq!(sqlite.vacuum_into(source, dest), Ok(SnapshotPath::Fallback));
        assert_eq!(fs.file(dest), Some(b"db".to_vec()));
        assert_eq!(
            sqlite.vacuum_into(source, dest),
            Err(SqliteError::DestExists(dest.to_path_buf()))
        );
        assert_eq!(sqlite.integrity_check(dest), Ok(()));
        Ok(())
    }
}
