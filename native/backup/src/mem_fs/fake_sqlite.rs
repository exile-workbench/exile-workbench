//! [`FakeSqlite`], the test double of [`Sqlite`] over a [`MemFs`].
use super::MemFs;
use crate::sqlite::{SnapshotPath, Sqlite, SqliteError};
use std::path::Path;

/// Test double of [`Sqlite`] over a [`MemFs`]: a snapshot copies the source file's bytes to
/// `dest`, refuses an existing `dest`, and answers the path, error and integrity result the test
/// set. Its calls go into the file system's journal.
#[derive(Debug, Clone)]
pub struct FakeSqlite {
    fs: MemFs,
    version: String,
    options: Vec<String>,
    path: SnapshotPath,
    snapshot_error: Option<SqliteError>,
    integrity: Result<(), Vec<String>>,
}

impl FakeSqlite {
    /// A fake on `fs`: version `3.54.1`, no compile option, the read-only path, integrity `ok`.
    pub fn new(fs: MemFs) -> Self {
        Self {
            fs,
            version: "3.54.1".to_string(),
            options: Vec::new(),
            path: SnapshotPath::ReadOnly,
            snapshot_error: None,
            integrity: Ok(()),
        }
    }

    /// What [`Sqlite::version`] answers.
    pub fn with_version(mut self, version: &str) -> Self {
        self.version = version.to_string();
        self
    }

    /// What [`Sqlite::compile_options`] answers.
    pub fn with_options(mut self, options: Vec<String>) -> Self {
        self.options = options;
        self
    }

    /// The path a passing snapshot answers.
    pub fn with_path(mut self, path: SnapshotPath) -> Self {
        self.path = path;
        self
    }

    /// Makes [`Sqlite::vacuum_into`] fail with `error`, writing nothing.
    pub fn with_snapshot_error(mut self, error: SqliteError) -> Self {
        self.snapshot_error = Some(error);
        self
    }

    /// What [`Sqlite::integrity_check`] answers.
    pub fn with_integrity(mut self, integrity: Result<(), Vec<String>>) -> Self {
        self.integrity = integrity;
        self
    }
}

impl Sqlite for FakeSqlite {
    fn version(&self) -> String {
        self.version.clone()
    }

    fn compile_options(&self) -> Result<Vec<String>, SqliteError> {
        Ok(self.options.clone())
    }

    fn vacuum_into(&self, source: &Path, dest: &Path) -> Result<SnapshotPath, SqliteError> {
        self.fs.journal.record(format!(
            "sqlite.vacuum_into {} -> {}",
            source.display(),
            dest.display()
        ));
        let mut state = self.fs.state.borrow_mut();
        if state.files.contains_key(dest) || state.is_dir(dest) {
            return Err(SqliteError::DestExists(dest.to_path_buf()));
        }
        if let Some(error) = &self.snapshot_error {
            return Err(error.clone());
        }
        let bytes =
            state.files.get(source).cloned().ok_or_else(|| {
                SqliteError::Source(format!("unable to open {}", source.display()))
            })?;
        if !dest.parent().is_some_and(|parent| state.is_dir(parent)) {
            return Err(SqliteError::Io(format!(
                "unable to open {}",
                dest.display()
            )));
        }
        state.files.insert(dest.to_path_buf(), bytes);
        Ok(self.path)
    }

    fn integrity_check(&self, path: &Path) -> Result<(), Vec<String>> {
        self.fs
            .journal
            .record(format!("sqlite.integrity_check {}", path.display()));
        self.integrity.clone()
    }
}
