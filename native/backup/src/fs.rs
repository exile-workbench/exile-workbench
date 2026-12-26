//! Files: the [`Fs`] port and its std adapter [`StdFs`], with the path guard of S9 R15 and R43.
//!
//! Every path is absolute. Paths compare as real paths (junctions resolved) through
//! [`path::real_path`], then as [`path::path_key`]s: no `\\?\` prefix, no trailing separator, lower case.
use crate::platform::file_identity;
use path::{is_dangling, key_contains, path_key, real_path};
use std::fmt;
use std::fs::{File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Component, Path, PathBuf};

pub mod path;

/// A failed file operation. Every variant names the path it failed on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FsError {
    /// The guard refused the path: outside both folders, or a write outside the backup folder (R15).
    Refused(PathBuf),
    /// The guard cannot judge the path: a name holds a stream (`:`), or a link on the way points
    /// at an absent target. It names that path or link.
    Unjudgeable(PathBuf),
    /// The path does not exist.
    NotFound(PathBuf),
    /// The path exists where a new file was asked for.
    Exists(PathBuf),
    /// Any other OS error, with its code when the OS gave one.
    Io {
        /// The path the operation ran on.
        path: PathBuf,
        /// The OS error code (`GetLastError`), when there is one.
        code: Option<i32>,
        /// The OS message.
        msg: String,
    },
}

impl FsError {
    /// Maps an [`io::Error`] on `path` to the variant that names it.
    pub fn from_io(path: &Path, error: &io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::NotFound => Self::NotFound(path.to_path_buf()),
            io::ErrorKind::AlreadyExists => Self::Exists(path.to_path_buf()),
            _ => Self::Io {
                path: path.to_path_buf(),
                code: error.raw_os_error(),
                msg: error.to_string(),
            },
        }
    }
}

impl fmt::Display for FsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Refused(path) => write!(
                f,
                "refused: {} is outside the folders it may touch",
                path.display()
            ),
            Self::Unjudgeable(path) => write!(
                f,
                "refused: {} names a stream or a link whose target is absent",
                path.display()
            ),
            Self::NotFound(path) => write!(f, "not found: {}", path.display()),
            Self::Exists(path) => write!(f, "already exists: {}", path.display()),
            Self::Io {
                path,
                code: Some(code),
                msg,
            } => write!(f, "{}: os error {code}: {msg}", path.display()),
            Self::Io {
                path,
                code: None,
                msg,
            } => write!(f, "{}: {msg}", path.display()),
        }
    }
}

impl std::error::Error for FsError {}

/// What [`Fs::stat`] tells about a path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Meta {
    /// The length in bytes, 0 for a folder.
    pub len: u64,
    /// True for a folder.
    pub is_dir: bool,
}

/// The identity of a file or folder ([`Fs::identity`]): equal for every path that names it,
/// a UNC loopback share, `subst` drive, junction or case variant included.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FileId {
    /// The volume serial number.
    pub volume: u32,
    /// The file index on that volume.
    pub index: u64,
}

/// One child of a folder, from [`Fs::list`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    /// The child's absolute path.
    pub path: PathBuf,
    /// Its length and kind.
    pub meta: Meta,
}

/// A new file being written, from [`Fs::write_new`]. Dropping it closes the file.
pub trait FileWriter {
    /// Appends `bytes`.
    fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), FsError>;
    /// Flushes the file to the disk (`File::sync_all`).
    fn fsync(&mut self) -> Result<(), FsError>;
}

/// The file port. Every path is absolute. The program touches files only through it.
pub trait Fs {
    /// The writer [`Fs::write_new`] hands out.
    type Writer: FileWriter;

    /// Length and kind of `path`, `None` when it does not exist.
    fn stat(&self, path: &Path) -> Result<Option<Meta>, FsError>;
    /// The direct children of the folder `dir`, files and folders.
    fn list(&self, dir: &Path) -> Result<Vec<Entry>, FsError>;
    /// Every file under `dir` at any depth, sorted. Links are not followed.
    fn list_files_deep(&self, dir: &Path) -> Result<Vec<PathBuf>, FsError>;
    /// Reads from `offset` into `buf` until it is full or the file ends, and answers the count.
    fn read_chunk(&self, path: &Path, offset: u64, buf: &mut [u8]) -> Result<usize, FsError>;
    /// Creates `path`, refusing one that exists ([`FsError::Exists`]).
    fn write_new(&self, path: &Path) -> Result<Self::Writer, FsError>;
    /// Renames `from` to `to`, replacing a file at `to`.
    fn rename(&self, from: &Path, to: &Path) -> Result<(), FsError>;
    /// Removes the file `path`.
    fn remove(&self, path: &Path) -> Result<(), FsError>;
    /// Creates the folder `dir` and every missing parent.
    fn mkdirp(&self, dir: &Path) -> Result<(), FsError>;
    /// Judges `path` as a read without opening it, for a reader outside this port (SQLite).
    fn admit_read(&self, path: &Path) -> Result<(), FsError>;
    /// Judges `path` as a write without opening it, for a writer outside this port (the lock,
    /// SQLite's `VACUUM INTO`), right before that writer opens it.
    fn admit_write(&self, path: &Path) -> Result<(), FsError>;
    /// The real path R43 compares: see [`real_path`].
    fn canonicalize(&self, path: &Path) -> Result<PathBuf, FsError>;
    /// The identity of the file or folder `path`, `None` when it does not exist (R43).
    fn identity(&self, path: &Path) -> Result<Option<FileId>, FsError>;
}

/// What an operation does to a path, for the guard.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Access {
    Read,
    Write,
}

/// The std adapter of [`Fs`], bound to the two folders it may touch (R15): inside the backup
/// folder it creates, writes, renames and removes, else inside the data folder it only reads,
/// else it refuses. The backup folder is judged first, since the default one lies inside the data
/// folder.
#[derive(Debug, Clone)]
pub struct StdFs {
    data_key: String,
    backup_key: String,
}

impl StdFs {
    /// Binds the adapter to `data_dir` and `backup_dir`, compared as real paths.
    pub fn new(data_dir: &Path, backup_dir: &Path) -> Result<Self, FsError> {
        Ok(Self {
            data_key: path_key(&real_path(data_dir)?),
            backup_key: path_key(&real_path(backup_dir)?),
        })
    }

    fn judge(&self, path: &Path, access: Access) -> Result<(), FsError> {
        let lexical_only = path
            .components()
            .all(|part| !matches!(part, Component::ParentDir | Component::CurDir));
        if !path.is_absolute() || !lexical_only {
            return Err(FsError::Refused(path.to_path_buf()));
        }
        // `canonicalize`, never bare `real_path`: a link to an absent target would read as the
        // lexical path and admit a write that lands where it points (C1).
        let key = path_key(&self.canonicalize(path)?);
        let allowed = key_contains(&self.backup_key, &key)
            || (access == Access::Read && key_contains(&self.data_key, &key));
        if allowed {
            Ok(())
        } else {
            Err(FsError::Refused(path.to_path_buf()))
        }
    }
}

/// The file [`StdFs::write_new`] creates.
#[derive(Debug)]
pub struct StdWriter {
    path: PathBuf,
    file: File,
}

impl FileWriter for StdWriter {
    fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), FsError> {
        self.file
            .write_all(bytes)
            .map_err(|error| FsError::from_io(&self.path, &error))
    }

    fn fsync(&mut self) -> Result<(), FsError> {
        self.file
            .sync_all()
            .map_err(|error| FsError::from_io(&self.path, &error))
    }
}

fn meta_of(metadata: &std::fs::Metadata) -> Meta {
    Meta {
        len: if metadata.is_dir() { 0 } else { metadata.len() },
        is_dir: metadata.is_dir(),
    }
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), FsError> {
    let entries = std::fs::read_dir(dir).map_err(|error| FsError::from_io(dir, &error))?;
    for entry in entries {
        let entry = entry.map_err(|error| FsError::from_io(dir, &error))?;
        let path = entry.path();
        let kind = entry
            .file_type()
            .map_err(|error| FsError::from_io(&path, &error))?;
        if kind.is_dir() {
            walk(&path, out)?;
        } else if kind.is_file() {
            out.push(path);
        }
    }
    Ok(())
}

impl Fs for StdFs {
    type Writer = StdWriter;

    fn stat(&self, path: &Path) -> Result<Option<Meta>, FsError> {
        self.judge(path, Access::Read)?;
        match std::fs::metadata(path) {
            Ok(metadata) => Ok(Some(meta_of(&metadata))),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(FsError::from_io(path, &error)),
        }
    }

    fn list(&self, dir: &Path) -> Result<Vec<Entry>, FsError> {
        self.judge(dir, Access::Read)?;
        let entries = std::fs::read_dir(dir).map_err(|error| FsError::from_io(dir, &error))?;
        let mut out = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|error| FsError::from_io(dir, &error))?;
            let path = entry.path();
            let metadata = entry
                .metadata()
                .map_err(|error| FsError::from_io(&path, &error))?;
            out.push(Entry {
                path,
                meta: meta_of(&metadata),
            });
        }
        out.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(out)
    }

    fn list_files_deep(&self, dir: &Path) -> Result<Vec<PathBuf>, FsError> {
        self.judge(dir, Access::Read)?;
        let mut out = Vec::new();
        walk(dir, &mut out)?;
        out.sort();
        Ok(out)
    }

    fn read_chunk(&self, path: &Path, offset: u64, buf: &mut [u8]) -> Result<usize, FsError> {
        self.judge(path, Access::Read)?;
        let io_error = |error: io::Error| FsError::from_io(path, &error);
        let mut file = File::open(path).map_err(io_error)?;
        file.seek(SeekFrom::Start(offset)).map_err(io_error)?;
        let mut filled = 0;
        while filled < buf.len() {
            let Some(rest) = buf.get_mut(filled..) else {
                break;
            };
            match file.read(rest) {
                Ok(0) => break,
                Ok(n) => filled += n,
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) => return Err(io_error(error)),
            }
        }
        Ok(filled)
    }

    fn write_new(&self, path: &Path) -> Result<StdWriter, FsError> {
        self.judge(path, Access::Write)?;
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map_err(|error| FsError::from_io(path, &error))?;
        Ok(StdWriter {
            path: path.to_path_buf(),
            file,
        })
    }

    fn rename(&self, from: &Path, to: &Path) -> Result<(), FsError> {
        self.judge(from, Access::Write)?;
        self.judge(to, Access::Write)?;
        std::fs::rename(from, to).map_err(|error| FsError::from_io(from, &error))
    }

    fn remove(&self, path: &Path) -> Result<(), FsError> {
        self.judge(path, Access::Write)?;
        std::fs::remove_file(path).map_err(|error| FsError::from_io(path, &error))
    }

    fn mkdirp(&self, dir: &Path) -> Result<(), FsError> {
        self.judge(dir, Access::Write)?;
        std::fs::create_dir_all(dir).map_err(|error| FsError::from_io(dir, &error))
    }

    fn admit_read(&self, path: &Path) -> Result<(), FsError> {
        self.judge(path, Access::Read)
    }

    fn admit_write(&self, path: &Path) -> Result<(), FsError> {
        self.judge(path, Access::Write)
    }

    /// Unguarded: it opens nothing and is the guard's own measure. A link on the way whose
    /// target is absent refuses: where it points cannot be judged, and the target may appear later.
    fn canonicalize(&self, path: &Path) -> Result<PathBuf, FsError> {
        match path.ancestors().find(|ancestor| is_dangling(ancestor)) {
            Some(link) => Err(FsError::Unjudgeable(link.to_path_buf())),
            None => real_path(path),
        }
    }

    /// Unguarded like [`Fs::canonicalize`]: it opens `path` for its attributes only, never its
    /// bytes, and the handle closes when the `File` drops.
    fn identity(&self, path: &Path) -> Result<Option<FileId>, FsError> {
        /// `FILE_READ_ATTRIBUTES`: the one right `GetFileInformationByHandle` needs.
        const READ_ATTRIBUTES: u32 = 0x80;
        /// `FILE_FLAG_BACKUP_SEMANTICS`: lets the open take a folder.
        const BACKUP_SEMANTICS: u32 = 0x0200_0000;
        let opened = OpenOptions::new()
            .access_mode(READ_ATTRIBUTES)
            .custom_flags(BACKUP_SEMANTICS)
            .open(path);
        let file = match opened {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(FsError::from_io(path, &error)),
        };
        let (volume, index) = file_identity(&file).map_err(|code| {
            FsError::from_io(path, &io::Error::from_raw_os_error(code.cast_signed()))
        })?;
        Ok(Some(FileId { volume, index }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error;

    fn assert_refused(result: Result<(), FsError>, path: &Path) {
        match result {
            Err(FsError::Refused(refused)) => {
                assert_eq!(refused, path);
                let text = FsError::Refused(refused).to_string();
                assert!(text.contains(&path.display().to_string()), "{text}");
            }
            other => panic!("{} was not refused: {other:?}", path.display()),
        }
    }

    #[test]
    fn writes_only_under_the_backup_dir_reads_only_under_the_data_dir_and_refuses_any_other_path_naming_it()
    -> Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let data = root.path().join("data");
        let backup = data.join("backups");
        let other = root.path().join("other");
        std::fs::create_dir_all(&backup)?;
        std::fs::create_dir_all(&other)?;
        std::fs::write(data.join("state.db"), b"state")?;
        std::fs::write(other.join("x.txt"), b"other")?;
        let fs = StdFs::new(&data, &backup)?;

        // Inside the backup folder (itself inside the data folder): create, write, rename, remove.
        let tmp = backup.join("a.tmp");
        let mut writer = fs.write_new(&tmp)?;
        writer.write_chunk(b"abc")?;
        writer.fsync()?;
        drop(writer);
        assert!(matches!(fs.write_new(&tmp), Err(FsError::Exists(_))));
        fs.rename(&tmp, &backup.join("a"))?;
        fs.mkdirp(&backup.join("poe2").join("state"))?;
        assert_eq!(fs.stat(&backup.join("a"))?.map(|meta| meta.len), Some(3));
        fs.remove(&backup.join("a"))?;

        // Inside the data folder: read only.
        let mut buf = [0u8; 16];
        assert_eq!(fs.read_chunk(&data.join("state.db"), 0, &mut buf)?, 5);
        assert_eq!(&buf[..5], b"state");
        assert!(
            fs.list(&data)?
                .iter()
                .any(|entry| entry.path.ends_with("state.db"))
        );

        let new_file = data.join("new.txt");
        assert_refused(fs.write_new(&new_file).map(drop), &new_file);
        // A writer outside the port (the lock, VACUUM INTO) is judged the same way.
        fs.admit_write(&backup.join("backup.lock"))?;
        fs.admit_read(&data.join("state.db"))?;
        assert_refused(
            fs.admit_write(&data.join("backup.lock")),
            &data.join("backup.lock"),
        );
        assert_refused(fs.admit_read(&other.join("x.txt")), &other.join("x.txt"));
        assert_refused(fs.mkdirp(&data.join("dir")), &data.join("dir"));
        assert_refused(fs.remove(&data.join("state.db")), &data.join("state.db"));
        assert_refused(
            fs.rename(&data.join("state.db"), &backup.join("moved")),
            &data.join("state.db"),
        );
        // Anywhere else: nothing, not even a read.
        let outside = other.join("x.txt");
        assert_refused(fs.read_chunk(&outside, 0, &mut buf).map(drop), &outside);
        assert_refused(fs.stat(&outside).map(drop), &outside);
        let escape = backup.join("..").join("..").join("other").join("y.txt");
        assert_refused(fs.write_new(&escape).map(drop), &escape);

        assert!(!new_file.exists());
        assert!(data.join("state.db").exists());
        assert!(!other.join("y.txt").exists());
        Ok(())
    }

    #[test]
    fn a_real_folders_identity_carries_its_volume_serial_and_an_absent_path_has_none()
    -> Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let fs = StdFs::new(root.path(), root.path())?;
        let id = fs.identity(root.path())?.ok_or("no identity")?;
        // An NTFS volume's serial is never 0: a dropped volume half would read 0 (M3).
        assert_ne!(id.volume, 0);
        let upper = PathBuf::from(root.path().to_string_lossy().to_uppercase());
        assert_eq!(fs.identity(&upper)?, Some(id));
        assert_eq!(fs.identity(&root.path().join("absent"))?, None);
        Ok(())
    }
}
