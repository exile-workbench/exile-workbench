//! The copy jobs of a run (S9 R10, R11, R12, R36): what a job is, why one failed, and the paced
//! [`Copier`] every archive, vision and settings copy goes through.
use crate::output::Event;
use crate::state::with_suffix;
use ew_backup::clock::Clock;
use ew_backup::fs::{Fs, FsError};
use ew_backup::pace::{CHUNK_BYTES, Copied, CopyFailure, Pace, copy_paced};
use std::fmt;
use std::path::{Path, PathBuf};

/// Which copy a [`Job`] is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// A closed archive day file (R10).
    Archive,
    /// A vision image (R11).
    Vision,
}

impl Kind {
    pub(crate) fn copied(self) -> Event {
        match self {
            Self::Archive => Event::ArchiveCopied,
            Self::Vision => Event::VisionCopied,
        }
    }
}

/// One file the listing chose to copy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Job {
    /// Archive or vision.
    pub kind: Kind,
    /// The source under the data folder.
    pub source: PathBuf,
    /// The final name under the backup folder.
    pub dest: PathBuf,
    /// The source's size at listing: bytes `[0, bytes)` are copied.
    pub bytes: u64,
    /// The sha256 the source must have (a vision file's name), if any.
    pub sha256: Option<String>,
}

/// A path the listing could not judge, or a copy larger than its source: a failed file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Problem {
    /// The path it names.
    pub path: PathBuf,
    /// What is wrong.
    pub why: String,
}

impl Problem {
    /// A problem on `path`.
    pub fn new(path: &Path, why: String) -> Self {
        Self {
            path: path.to_path_buf(),
            why,
        }
    }
}

/// Why one copy failed. Its tmp file is removed, or the error says it stays.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CopyError {
    /// A file call failed.
    Fs(FsError),
    /// The paced copy failed.
    Copy(CopyFailure),
    /// The read-back of the tmp file differs from the bytes read (R10).
    Mismatch(PathBuf),
    /// The copy is whole but its content is refused: a name's hash, a JSON parse.
    Rejected(String),
    /// The copy failed and its tmp file could not be removed: the next preflight sweeps it.
    TmpStays {
        /// Why the copy failed.
        why: Box<CopyError>,
        /// Why the removal failed.
        error: FsError,
    },
}

impl From<FsError> for CopyError {
    fn from(error: FsError) -> Self {
        Self::Fs(error)
    }
}

impl From<CopyFailure> for CopyError {
    fn from(error: CopyFailure) -> Self {
        Self::Copy(error)
    }
}

impl fmt::Display for CopyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Fs(error) => error.fmt(f),
            Self::Copy(error) => error.fmt(f),
            Self::Mismatch(tmp) => write!(
                f,
                "the read-back of {} differs from the bytes read",
                tmp.display()
            ),
            Self::Rejected(why) => f.write_str(why),
            Self::TmpStays { why, error } => write!(f, "{why}, and the tmp file stays: {error}"),
        }
    }
}

impl std::error::Error for CopyError {}

/// Copies files through `<dest>.tmp` under one [`Pace`] for the whole run (R36).
#[derive(Debug)]
pub struct Copier<'a, F, C> {
    fs: &'a F,
    clock: &'a C,
    pace: Pace,
}

impl<'a, F: Fs, C: Clock> Copier<'a, F, C> {
    /// A copier with a fresh budget.
    pub fn new(fs: &'a F, clock: &'a C) -> Self {
        Self {
            fs,
            clock,
            pace: Pace::new(),
        }
    }

    /// Creates the folder `dir`.
    pub fn mkdirp(&self, dir: &Path) -> Result<(), CopyError> {
        Ok(self.fs.mkdirp(dir)?)
    }

    /// Reads the first `len` bytes of `path`, paced like a copy.
    pub fn read_all(&mut self, path: &Path, len: u64) -> Result<Vec<u8>, CopyError> {
        let mut bytes = Vec::new();
        let mut buf = vec![0u8; CHUNK_BYTES];
        let mut offset = 0u64;
        while offset < len {
            let want =
                usize::try_from(len - offset).map_or(CHUNK_BYTES, |left| left.min(CHUNK_BYTES));
            let chunk = buf.get_mut(..want).unwrap_or_default();
            self.pace.before(self.clock, want as u64);
            let read = self.fs.read_chunk(path, offset, chunk)?;
            if read == 0 {
                break;
            }
            bytes.extend_from_slice(chunk.get(..read).unwrap_or_default());
            offset += read as u64;
        }
        Ok(bytes)
    }

    /// Copies `[0, size)` of `source` into `<dest>.tmp`, checks the read-back and `accept`, and
    /// only then renames it over `dest` (R16: no final name holds an unverified file).
    pub fn copy_through_tmp(
        &mut self,
        source: &Path,
        dest: &Path,
        size: u64,
        accept: impl FnOnce(&mut Self, &Path, &Copied) -> Result<(), CopyError>,
    ) -> Result<u64, CopyError> {
        let tmp = with_suffix(dest, ".tmp");
        let checked = copy_paced(self.fs, self.clock, &mut self.pace, source, &tmp, size)
            .map_err(CopyError::from)
            .and_then(|copied| {
                if copied.matches() {
                    Ok(copied)
                } else {
                    Err(CopyError::Mismatch(tmp.clone()))
                }
            })
            .and_then(|copied| accept(self, &tmp, &copied).map(|()| copied.bytes));
        checked
            .and_then(|bytes| {
                self.fs.rename(&tmp, dest)?;
                Ok(bytes)
            })
            .map_err(|why| self.discard(&tmp, why))
    }

    /// Copies one listed file into its folder.
    pub fn copy_job(&mut self, job: &Job) -> Result<u64, CopyError> {
        if let Some(folder) = job.dest.parent() {
            self.mkdirp(folder)?;
        }
        self.copy_through_tmp(
            &job.source,
            &job.dest,
            job.bytes,
            |_, _, copied| match &job.sha256 {
                Some(name) if *name != copied.source_sha256 => Err(CopyError::Rejected(format!(
                    "its sha256 {} differs from its name",
                    copied.source_sha256
                ))),
                _ => Ok(()),
            },
        )
    }

    fn discard(&self, tmp: &Path, why: CopyError) -> CopyError {
        match self.fs.remove(tmp) {
            Ok(()) | Err(FsError::NotFound(_)) => why,
            Err(error) => CopyError::TmpStays {
                why: Box::new(why),
                error,
            },
        }
    }
}
