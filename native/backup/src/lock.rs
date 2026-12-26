//! The run lock (S9 R7, E22, S26 R3): PoE2's `<backup-dir>\backup.lock` or PoE1's `poe1\backup.lock`, held
//! open with share mode none.
//!
//! No retry: a second run fails at once. Windows closes the handle when the process ends, a kill
//! included, so a dead run never leaves the lock held.
use std::fmt;
use std::fs::{File, OpenOptions};
use std::os::windows::fs::OpenOptionsExt;
use std::path::Path;

/// `ERROR_SHARING_VIOLATION`: another handle holds the file.
const SHARING_VIOLATION: i32 = 32;

/// The held lock. Dropping it releases the file.
#[derive(Debug)]
pub struct Lock {
    _file: File,
}

/// Why the lock was not taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LockError {
    /// Another run holds it (OS error 32): `backup.locked`.
    Busy,
    /// Any other open error, with its OS code: `backup.target_unavailable`.
    Unavailable(Option<i32>),
}

impl fmt::Display for LockError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Busy => write!(f, "the backup lock is held by another run"),
            Self::Unavailable(Some(code)) => {
                write!(f, "the backup lock cannot be opened: os error {code}")
            }
            Self::Unavailable(None) => write!(f, "the backup lock cannot be opened"),
        }
    }
}

impl std::error::Error for LockError {}

/// `FILE_FLAG_OPEN_REPARSE_POINT`: a link at the lock path is opened itself, never followed.
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;

/// Opens `path` (created when absent) with share mode none and holds it.
pub fn hold(path: &Path) -> Result<Lock, LockError> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .custom_flags(OPEN_REPARSE_POINT)
        .open(path)
        .map(|file| Lock { _file: file })
        .map_err(|error| match error.raw_os_error() {
            Some(SHARING_VIOLATION) => LockError::Busy,
            code => LockError::Unavailable(code),
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error;

    #[test]
    fn a_second_open_of_a_held_lock_answers_locked_at_once_and_a_dropped_lock_opens_again()
    -> Result<(), Box<dyn Error>> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("backup.lock");
        let first = hold(&path)?;
        assert!(matches!(hold(&path), Err(LockError::Busy)));
        drop(first);
        let _again = hold(&path)?;
        Ok(())
    }

    #[test]
    fn an_open_error_other_than_a_sharing_violation_answers_unavailable_with_its_code()
    -> Result<(), Box<dyn Error>> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("missing").join("backup.lock");
        // ERROR_PATH_NOT_FOUND.
        assert!(matches!(hold(&path), Err(LockError::Unavailable(Some(3)))));
        Ok(())
    }
}
