//! SQLite: the [`Sqlite`] port and its adapter [`Rusqlite`] over the bundled build (S9 R4, R5,
//! R9, R41).
//!
//! The snapshot is one `VACUUM INTO` on its own read-only connection, the copy then set to
//! `journal_mode = delete` so it is one self-contained file.
use rusqlite::{Connection, ErrorCode, OpenFlags};
use std::fmt;
use std::path::{Path, PathBuf};

/// The most `integrity_check` lines an `Err` carries (R5).
pub const INTEGRITY_LINES: usize = 20;

/// Which connection the snapshot ran on (R4's fallback, Q1). The log line `backup.snapshot_path`
/// names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SnapshotPath {
    /// The source opened `SQLITE_OPEN_READ_ONLY`.
    ReadOnly,
    /// The read-only open refused `VACUUM INTO`, so the source opened read-write, no create flag.
    Fallback,
}

impl SnapshotPath {
    /// The name the log writes.
    pub fn name(self) -> &'static str {
        match self {
            Self::ReadOnly => "read-only",
            Self::Fallback => "fallback",
        }
    }
}

/// Why a snapshot failed, in R4's classes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SqliteError {
    /// `dest` exists: `VACUUM INTO` needs a new file.
    DestExists(PathBuf),
    /// `SQLITE_FULL`: the disk is full.
    Full(String),
    /// `SQLITE_IOERR*`, or the copy could not be opened or set to `delete`.
    Io(String),
    /// Any other failure, laid on the source.
    Source(String),
}

impl fmt::Display for SqliteError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::DestExists(path) => write!(f, "the snapshot target exists: {}", path.display()),
            Self::Full(msg) => write!(f, "disk full: {msg}"),
            Self::Io(msg) => write!(f, "i/o: {msg}"),
            Self::Source(msg) => write!(f, "source: {msg}"),
        }
    }
}

impl std::error::Error for SqliteError {}

/// The SQLite port.
pub trait Sqlite {
    /// The SQLite library version, as `3.54.1`.
    fn version(&self) -> String;
    /// `PRAGMA compile_options`, without the `SQLITE_` prefix.
    fn compile_options(&self) -> Result<Vec<String>, SqliteError>;
    /// Snapshots `source` into the new file `dest` (R9) and answers which path ran.
    fn vacuum_into(&self, source: &Path, dest: &Path) -> Result<SnapshotPath, SqliteError>;
    /// `PRAGMA integrity_check` on a fresh read-only connection: `Ok` only for exactly one row
    /// `ok`, else at most the first [`INTEGRITY_LINES`] lines.
    fn integrity_check(&self, path: &Path) -> Result<(), Vec<String>>;
}

/// The bundled SQLite through `rusqlite`.
#[derive(Debug, Clone, Copy, Default)]
pub struct Rusqlite;

/// Where an error happened, for R4's classes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stage {
    Source,
    Vacuum,
    Dest,
}

fn classify(error: &rusqlite::Error, stage: Stage) -> SqliteError {
    let msg = error.to_string();
    match (error.sqlite_error_code(), stage) {
        (Some(ErrorCode::DiskFull), _) => SqliteError::Full(msg),
        (Some(ErrorCode::SystemIoFailure), _)
        | (Some(ErrorCode::CannotOpen), Stage::Vacuum)
        | (_, Stage::Dest) => SqliteError::Io(msg),
        _ => SqliteError::Source(msg),
    }
}

fn close(connection: Connection, stage: Stage) -> Result<(), SqliteError> {
    connection
        .close()
        .map_err(|(_, error)| classify(&error, stage))
}

/// A failed step of [`vacuum`] with the stage it failed in.
type Failed = (Stage, rusqlite::Error);

/// Opens `source` with `flags` and runs the snapshot statement, `synchronous=FULL` first on the
/// read-only path (the fallback runs only the statement, R9).
fn vacuum(source: &Path, dest: &str, path: SnapshotPath) -> Result<(), Failed> {
    let flags = match path {
        SnapshotPath::ReadOnly => OpenFlags::SQLITE_OPEN_READ_ONLY,
        SnapshotPath::Fallback => OpenFlags::SQLITE_OPEN_READ_WRITE,
    };
    let connection =
        Connection::open_with_flags(source, flags).map_err(|error| (Stage::Source, error))?;
    if path == SnapshotPath::ReadOnly {
        connection
            .pragma_update(None, "synchronous", "FULL")
            .map_err(|error| (Stage::Source, error))?;
    }
    connection
        .execute("VACUUM INTO ?1", [dest])
        .map_err(|error| (Stage::Vacuum, error))?;
    connection
        .close()
        .map_err(|(_, error)| (Stage::Source, error))
}

fn is_read_only_refusal(error: &rusqlite::Error) -> bool {
    error.sqlite_error_code() == Some(ErrorCode::ReadOnly)
}

/// Sets the new copy to a rollback journal, so no `-wal` or `-shm` stays beside it.
fn set_journal_delete(dest: &Path) -> Result<(), SqliteError> {
    let connection = Connection::open_with_flags(dest, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|error| classify(&error, Stage::Dest))?;
    let mode: String = connection
        .query_row("PRAGMA journal_mode = delete", [], |row| row.get(0))
        .map_err(|error| classify(&error, Stage::Dest))?;
    close(connection, Stage::Dest)?;
    if mode == "delete" {
        Ok(())
    } else {
        Err(SqliteError::Io(format!("journal_mode stayed {mode}")))
    }
}

impl Sqlite for Rusqlite {
    fn version(&self) -> String {
        rusqlite::version().to_string()
    }

    fn compile_options(&self) -> Result<Vec<String>, SqliteError> {
        let read = || -> Result<Vec<String>, rusqlite::Error> {
            let connection = Connection::open_in_memory()?;
            let mut statement = connection.prepare("PRAGMA compile_options")?;
            statement
                .query_map([], |row| row.get::<_, String>(0))?
                .collect()
        };
        read().map_err(|error| classify(&error, Stage::Source))
    }

    fn vacuum_into(&self, source: &Path, dest: &Path) -> Result<SnapshotPath, SqliteError> {
        if std::fs::symlink_metadata(dest).is_ok() {
            return Err(SqliteError::DestExists(dest.to_path_buf()));
        }
        let dest_text = dest
            .to_str()
            .ok_or_else(|| SqliteError::Io(format!("not UTF-8: {}", dest.display())))?;
        let path = match vacuum(source, dest_text, SnapshotPath::ReadOnly) {
            Ok(()) => SnapshotPath::ReadOnly,
            Err((Stage::Vacuum, error)) if is_read_only_refusal(&error) => {
                // A refused statement may have created `dest`, which did not exist before.
                if std::fs::symlink_metadata(dest).is_ok() {
                    std::fs::remove_file(dest)
                        .map_err(|error| SqliteError::Io(error.to_string()))?;
                }
                vacuum(source, dest_text, SnapshotPath::Fallback)
                    .map_err(|(stage, error)| classify(&error, stage))?;
                SnapshotPath::Fallback
            }
            Err((stage, error)) => return Err(classify(&error, stage)),
        };
        set_journal_delete(dest)?;
        Ok(path)
    }

    fn integrity_check(&self, path: &Path) -> Result<(), Vec<String>> {
        let read = || -> Result<Vec<String>, rusqlite::Error> {
            let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            let mut statement = connection.prepare("PRAGMA integrity_check")?;
            statement
                .query_map([], |row| row.get::<_, String>(0))?
                .collect()
        };
        // SQLite may answer several problems in one row, joined by newlines: R5 counts lines.
        match read() {
            Ok(rows) if rows == ["ok"] => Ok(()),
            Ok(rows) => Err(rows
                .iter()
                .flat_map(|row| row.lines())
                .take(INTEGRITY_LINES)
                .map(str::to_string)
                .collect()),
            Err(error) => Err(vec![error.to_string()]),
        }
    }
}
