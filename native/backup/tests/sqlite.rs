//! The real SQLite adapter on small temp files (S9 R9, R41, AC60, AC67).
use ew_backup::sqlite::{Rusqlite, Sqlite, SqliteError};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::error::Error;
use std::path::{Path, PathBuf};

const FIXTURE: &str = include_str!("../../../packages/contracts/fixtures/backup/sqlite.json");

fn major_minor(version: &str) -> Option<(&str, &str)> {
    let mut parts = version.split('.');
    Some((parts.next()?, parts.next()?))
}

fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

fn raw_integrity_lines(path: &Path) -> Result<Vec<String>, rusqlite::Error> {
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut statement = connection.prepare("PRAGMA integrity_check")?;
    let rows: Vec<String> = statement
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<_, _>>()?;
    // One row may hold several newline-joined problems.
    Ok(rows
        .iter()
        .flat_map(|row| row.lines())
        .map(str::to_string)
        .collect())
}

#[test]
fn bundled_sqlite_equals_the_fixture_version_holds_every_schema_option_and_shares_the_store_major_minor()
-> Result<(), Box<dyn Error>> {
    let fixture: Value = serde_json::from_str(FIXTURE)?;
    let backup = fixture["backup"]["sqlite"]
        .as_str()
        .ok_or("backup.sqlite")?;
    let store = fixture["store"]["sqlite"].as_str().ok_or("store.sqlite")?;
    let wanted = fixture["schemaOptions"].as_array().ok_or("schemaOptions")?;

    assert_eq!(rusqlite::version(), backup);
    assert_eq!(Rusqlite.version(), backup);
    let options = Rusqlite.compile_options()?;
    let missing: Vec<&Value> = wanted
        .iter()
        .filter(|option| {
            !options
                .iter()
                .any(|have| option.as_str() == Some(have.as_str()))
        })
        .collect();
    assert!(!wanted.is_empty());
    assert!(missing.is_empty(), "the bundled build lacks {missing:?}");
    assert_eq!(major_minor(store), major_minor(backup));
    assert!(major_minor(backup).is_some());
    Ok(())
}

#[test]
fn a_snapshot_of_a_wal_source_held_open_names_its_path_reads_journal_mode_delete_passes_integrity_check_and_leaves_no_sidecar()
-> Result<(), Box<dyn Error>> {
    let dir = tempfile::tempdir()?;
    let source = dir.path().join("state-poe2.db");
    let writer = Connection::open(&source)?;
    let mode: String = writer.query_row("PRAGMA journal_mode = wal", [], |row| row.get(0))?;
    assert_eq!(mode, "wal");
    writer.pragma_update(None, "wal_autocheckpoint", 0)?;
    writer.execute_batch(
        "CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL) STRICT;
         INSERT INTO t (v) VALUES ('a'), ('b'), ('c'), ('d'), ('e');",
    )?;
    // The rows sit in committed WAL frames, held open by the second connection.
    assert!(std::fs::metadata(sidecar(&source, "-wal"))?.len() > 0);

    let dest = dir.path().join("state-poe2-2026-10-30.db.tmp");
    let path = Rusqlite.vacuum_into(&source, &dest)?;
    println!("snapshot path: {path:?}");

    let copy = Connection::open_with_flags(&dest, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mode: String = copy.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
    assert_eq!(mode, "delete");
    let rows: i64 = copy.query_row("SELECT count(*) FROM t", [], |row| row.get(0))?;
    assert_eq!(rows, 5);
    drop(copy);
    assert_eq!(Rusqlite.integrity_check(&dest), Ok(()));
    for suffix in ["-wal", "-shm", "-journal"] {
        assert!(!sidecar(&dest, suffix).exists(), "{suffix} beside the copy");
    }
    let still: i64 = writer.query_row("SELECT count(*) FROM t", [], |row| row.get(0))?;
    assert_eq!(still, 5);
    Ok(())
}

#[test]
fn an_existing_dest_is_refused_and_a_zeroed_page_fails_integrity_check_with_at_most_20_lines()
-> Result<(), Box<dyn Error>> {
    let dir = tempfile::tempdir()?;
    let source = dir.path().join("state.db");
    let page_size: i64 = {
        let connection = Connection::open(&source)?;
        connection.execute_batch(
            "CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL) STRICT;
             WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
             INSERT INTO t (v) SELECT printf('%0200d', i) FROM n;",
        )?;
        connection.query_row("PRAGMA page_size", [], |row| row.get(0))?
    };

    let dest = dir.path().join("copy.db");
    std::fs::write(&dest, b"keep")?;
    assert_eq!(
        Rusqlite.vacuum_into(&source, &dest),
        Err(SqliteError::DestExists(dest.clone()))
    );
    assert_eq!(std::fs::read(&dest)?, b"keep");
    assert_eq!(Rusqlite.integrity_check(&source), Ok(()));

    // Page 2 is the root of `t`: zeroing it orphans every leaf, far more than 20 lines.
    let page_size = usize::try_from(page_size)?;
    let mut bytes = std::fs::read(&source)?;
    bytes
        .get_mut(page_size..2 * page_size)
        .ok_or("the file has no page 2")?
        .fill(0);
    std::fs::write(&source, &bytes)?;
    let raw = raw_integrity_lines(&source)?;
    assert!(raw.len() > 20, "{raw:?}");

    let lines = Rusqlite
        .integrity_check(&source)
        .err()
        .ok_or("integrity_check passed")?;
    assert_eq!(lines.len(), 20);
    assert_eq!(lines.as_slice(), raw.get(..20).ok_or("raw lines")?);
    Ok(())
}
