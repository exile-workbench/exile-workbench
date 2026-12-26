//! Acceptance tests over the built `ew-backup` binary in temp folders (S9 R6, R7, R15, R16,
//! R37, R43: AC10, AC12, AC22, AC23, AC62, AC63), and over both games' files (S26 AC1, AC3).
mod common;

use common::{
    CLOSED_DAY, Folder, Junction, Running, TestResult, assert_stopped, integrity_ok, listing, run,
    sha256_of,
};
use rusqlite::{Connection, OpenFlags};
use std::ffi::OsString;
use std::fs::OpenOptions;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The deadline of a run over a small data folder.
const RUN: Duration = Duration::from_secs(60);
/// The deadline of a run that copies AC23's 64 MiB file at 8 MiB/s, read-back included.
const BIG_RUN: Duration = Duration::from_secs(180);
/// AC23's archive day file: the pace keeps its copy running for seconds.
const BIG_BYTES: usize = 64 * 1_048_576;

/// Every final name under the backup folder passes its check: the archive copy equals its
/// source, a state day file passes `integrity_check`. Leftover `*.tmp` names are not final.
fn final_names_pass(folder: &Folder, copy: &Path, source: &[u8]) -> TestResult {
    if !folder.backup.exists() {
        return Ok(());
    }
    for (relative, _) in listing(&folder.backup)? {
        let path = folder.backup.join(&relative);
        let name = relative.to_string_lossy().into_owned();
        if !path.is_file() || name.contains(".tmp") || name.ends_with("backup.lock") {
            continue;
        }
        if path == copy {
            assert!(
                std::fs::read(&path)? == source,
                "{name} differs from its source"
            );
        } else if name.ends_with(".db") {
            assert!(integrity_ok(&path)?, "{name} fails integrity_check");
        } else {
            return Err(format!("an unexpected final name {name}").into());
        }
    }
    Ok(())
}

#[test]
fn a_missing_backup_dir_value_an_unknown_flag_or_game_poe3_exits_2_backup_bad_args_with_no_progress_line()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let good = folder.argv(&folder.backup);
    let missing_value: Vec<OsString> = vec![
        "--data-dir".into(),
        folder.data.clone().into(),
        "--game".into(),
        "poe2".into(),
        "--backup-dir".into(),
    ];
    let unknown_flag: Vec<OsString> = good.iter().cloned().chain(["--verbose".into()]).collect();
    let mut poe3 = good.clone();
    *poe3.last_mut().ok_or("no --game value")? = "poe3".into();
    let before = listing(folder.root())?;
    for argv in [missing_value, unknown_flag, poe3] {
        let ran = run(&argv, folder.root(), RUN)?;
        assert_stopped(&ran, "backup.bad_args");
    }
    assert_eq!(listing(folder.root())?, before);
    Ok(())
}

#[test]
fn while_another_process_holds_backup_lock_a_run_exits_2_backup_locked_within_1000_ms_creating_no_file_and_after_the_holder_closes_it_the_next_run_takes_the_lock()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    std::fs::create_dir(&folder.backup)?;
    let held = hold_lock(&folder.backup.join("backup.lock"))?;
    let argv = folder.argv(&folder.backup);
    let before = listing(folder.root())?;

    let locked = run(&argv, folder.root(), RUN)?;
    assert_stopped(&locked, "backup.locked");
    assert!(locked.elapsed < Duration::from_millis(1000), "{locked:#?}");
    assert_eq!(listing(folder.root())?, before);

    drop(held);
    let next = run(&argv, folder.root(), RUN)?;
    assert_eq!(next.code, Some(0), "{next:#?}");
    assert!(!next.events().contains(&"backup.locked"), "{next:#?}");
    assert!(next.event("backup.state_copied").is_some(), "{next:#?}");
    Ok(())
}

#[test]
fn a_run_beside_a_second_connection_holding_the_source_open_in_wal_mode_leaves_the_state_file_its_wal_and_the_data_folder_listing_unchanged_but_the_shm()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    folder.add_archive(CLOSED_DAY, b"{\"n\":1}\n{\"n\":2}\n")?;
    folder.add_vision(b"not really a png")?;
    let db = folder.data.join("state-poe2.db");
    let wal = folder.data.join("state-poe2.db-wal");
    assert!(
        std::fs::metadata(&wal)?.len() > 0,
        "no committed WAL frames"
    );
    let files = |path: &Path| -> TestResult<(String, std::time::SystemTime)> {
        Ok((sha256_of(path)?, std::fs::metadata(path)?.modified()?))
    };
    let without_shm = |mut found: common::Listing| {
        found.remove(&PathBuf::from("state-poe2.db-shm"));
        found
    };
    let (db_before, wal_before) = (files(&db)?, files(&wal)?);
    let before = without_shm(listing(&folder.data)?);

    let ran = run(&folder.argv(&folder.backup), folder.root(), RUN)?;
    assert_eq!(ran.code, Some(0), "{ran:#?}");
    let path = ran.event("backup.snapshot_path").map(|line| &line["path"]);
    assert_eq!(
        path.and_then(|path| path.as_str()),
        Some("read-only"),
        "{ran:#?}"
    );

    assert_eq!(files(&db)?, db_before);
    assert_eq!(files(&wal)?, wal_before);
    assert_eq!(without_shm(listing(&folder.data)?), before);
    let rows: i64 = holder.query_row("SELECT count(*) FROM t", [], |row| row.get(0))?;
    assert_eq!(rows, 5);
    Ok(())
}

#[test]
fn a_run_killed_during_an_archive_copy_leaves_no_final_name_failing_its_check_and_the_next_run_exits_0_with_the_file_copied()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let bytes: Vec<u8> = (0..BIG_BYTES).map(|at| (at % 251) as u8).collect();
    let source = folder.add_archive(CLOSED_DAY, &bytes)?;
    let copy = folder.archive_copy(&source)?;
    let argv = folder.argv(&folder.backup);

    let mut killed = Running::start(&argv, folder.root())?;
    // Steps 1 and 2 are the snapshot and its check: the archive copy runs after them.
    killed.wait_for_line("progress 2/", RUN)?;
    assert!(killed.alive()?, "the run ended before the kill");
    killed.kill()?;
    drop(killed);
    assert!(
        !copy.exists(),
        "the copy got its final name before its check"
    );
    final_names_pass(&folder, &copy, &bytes)?;

    let next = run(&argv, folder.root(), BIG_RUN)?;
    assert_eq!(next.code, Some(0), "{next:#?}");
    assert!(next.event("backup.archive_copied").is_some(), "{next:#?}");
    assert!(
        std::fs::read(&copy)? == bytes,
        "the copy differs from its source"
    );
    final_names_pass(&folder, &copy, &bytes)?;
    let leftovers: Vec<PathBuf> = listing(&folder.backup)?
        .into_keys()
        .filter(|path| path.to_string_lossy().contains(".tmp"))
        .collect();
    assert!(leftovers.is_empty(), "{leftovers:?}");
    Ok(())
}

#[test]
fn the_first_stderr_line_is_backup_priority_with_class_idle_background_true_and_memory_priority_below_normal()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let ran = run(&folder.argv(&folder.backup), folder.root(), RUN)?;
    assert_eq!(ran.code, Some(0), "{ran:#?}");
    let first = ran.stderr.first().ok_or("no stderr line")?;
    assert_eq!(first["event"], "backup.priority", "{first}");
    assert_eq!(first["class"], 64, "{first}");
    assert_eq!(first["background"], true, "{first}");
    let memory = first["memoryPriority"]
        .as_u64()
        .ok_or("no memoryPriority")?;
    assert!(memory < 5, "{first}");
    Ok(())
}

#[test]
fn a_refused_target_exits_2_backup_bad_target_naming_its_rule_creates_no_file_and_a_junction_to_the_data_folders_parent_is_contains_data_dir()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let root = folder.root().to_path_buf();
    // A drive root is not run here: a faulty guard would write into it.
    let cases = [
        (PathBuf::from("backups"), "not-absolute"),
        (folder.data.clone(), "is-data-dir"),
        (root.clone(), "contains-data-dir"),
        (folder.data.join("archive").join("x"), "under-archive"),
        (folder.data.join("vision"), "under-vision"),
    ];
    for (dir, rule) in cases {
        let before = listing(&root)?;
        let ran = run(&folder.argv(&dir), &root, RUN)?;
        assert_stopped(&ran, "backup.bad_target");
        let refused = ran.event("backup.bad_target").map(|line| &line["rule"]);
        assert_eq!(
            refused.and_then(|rule| rule.as_str()),
            Some(rule),
            "{ran:#?}"
        );
        assert_eq!(listing(&root)?, before, "{} created a file", dir.display());
    }

    let link = root.join("link");
    let junction = Junction::new(&link, &root)?;
    let before = listing(&root)?;
    let ran = run(&folder.argv(&link), &root, RUN)?;
    assert_stopped(&ran, "backup.bad_target");
    let refused = ran.event("backup.bad_target").map(|line| &line["rule"]);
    assert_eq!(
        refused.and_then(|rule| rule.as_str()),
        Some("contains-data-dir"),
        "{ran:#?}"
    );
    assert_eq!(listing(&root)?, before);
    assert!(!root.join("backup.lock").exists());
    drop(junction);
    assert!(!link.exists());
    Ok(())
}

#[test]
fn a_backup_dir_that_is_a_link_to_an_absent_folder_under_archive_is_refused_by_the_guard_and_creates_nothing()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let root = folder.root().to_path_buf();
    let target = folder.data.join("archive").join("absent");
    let link = root.join("dangling");
    let junction = Junction::new(&link, &target)?;
    let before = listing(&root)?;
    let ran = run(&folder.argv(&link), &root, RUN)?;
    assert_stopped(&ran, "backup.target_unavailable");
    // The guard's refusal, not the OS failing the folder's creation later (N1).
    let why = ran
        .event("backup.target_unavailable")
        .and_then(|line| line["why"].as_str());
    assert!(
        why.is_some_and(|why| why.starts_with("refused")),
        "{ran:#?}"
    );
    assert_eq!(listing(&root)?, before);
    assert!(!target.exists());
    drop(junction);
    Ok(())
}

#[test]
fn the_file_guard_refuses_a_write_through_a_link_inside_the_backup_folder_to_an_absent_folder()
-> TestResult {
    use ew_backup::fs::{Fs, FsError, StdFs};
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let backup = folder.root().join("backups");
    std::fs::create_dir_all(&backup)?;
    let link = backup.join("j");
    let junction = Junction::new(&link, &folder.data.join("absent"))?;
    let fs = StdFs::new(&folder.data, &backup)?;
    let lock = link.join("backup.lock");
    // C1: the guard must not read a dangling link as the lexical path under the backup folder.
    let refused = fs.admit_write(&lock);
    assert_eq!(refused, Err(FsError::Unjudgeable(link.clone())));
    let text = refused.err().ok_or("admitted")?.to_string();
    assert_eq!(
        text,
        format!(
            "refused: {} names a stream or a link whose target is absent",
            link.display()
        )
    );
    assert!(fs.admit_read(&lock).is_err());
    assert!(fs.write_new(&lock).is_err());
    drop(junction);
    Ok(())
}

#[test]
fn a_link_planted_at_the_lock_path_creates_nothing_under_the_data_folder() -> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let backup = folder.root().join("backups");
    std::fs::create_dir_all(&backup)?;
    let planted = folder.data.join("planted.lock");
    // A file symlink, as the review planted it (needs Developer Mode or the symlink right).
    let link = backup.join("backup.lock");
    std::os::windows::fs::symlink_file(&planted, &link)?;
    let before = listing(&folder.data)?;
    let ran = run(&folder.argv(&backup), folder.root(), RUN)?;
    assert_stopped(&ran, "backup.target_unavailable");
    assert_eq!(listing(&folder.data)?, before, "{ran:#?}");
    assert!(std::fs::symlink_metadata(&planted).is_err());
    std::fs::remove_file(&link)?;
    Ok(())
}

#[test]
fn the_lock_never_follows_a_link_at_its_path() -> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let planted = folder.data.join("planted.lock");
    let lock = folder.root().join("backup.lock");
    std::os::windows::fs::symlink_file(&planted, &lock)?;
    // Taken or refused, the open lands on the link itself, never on its target (C1).
    drop(ew_backup::lock::hold(&lock));
    assert!(std::fs::symlink_metadata(&planted).is_err());
    std::fs::remove_file(&lock)?;
    Ok(())
}

#[test]
fn a_backup_dir_on_an_unreachable_unc_host_exits_2_backup_target_unavailable() -> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let dir = PathBuf::from(r"\\nosuchhost-ew-backup\share\x");
    let ran = run(&folder.argv(&dir), folder.root(), RUN)?;
    assert_stopped(&ran, "backup.target_unavailable");
    Ok(())
}

/// `path` through the loopback admin share of its drive (`\\<host>\C$\...`), or why that
/// share cannot be reached on this machine.
fn admin_share_alias(host: &str, path: &Path) -> Result<PathBuf, String> {
    let text = path.to_str().ok_or("the path is not UTF-8")?;
    let mut chars = text.chars();
    let (Some(drive), Some(':'), Some('\\')) = (chars.next(), chars.next(), chars.next()) else {
        return Err(format!("{text} is not a drive path"));
    };
    let alias = PathBuf::from(format!(r"\\{host}\{drive}$\{}", chars.as_str()));
    if alias.is_dir() {
        Ok(alias)
    } else {
        Err(format!("{} is not reachable", alias.display()))
    }
}

#[test]
fn a_loopback_admin_share_alias_of_the_data_folder_or_of_its_parent_exits_2_backup_bad_target_and_creates_no_file()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let root = folder.root().to_path_buf();
    for host in ["localhost", "127.0.0.1"] {
        let aliases = admin_share_alias(host, &folder.data)
            .and_then(|data| Ok((data, admin_share_alias(host, &root)?)));
        let (data, parent) = match aliases {
            Ok(aliases) => aliases,
            Err(why) => {
                eprintln!("SKIPPED the {host} admin share case: {why}");
                continue;
            }
        };
        eprintln!("RAN the {host} admin share case");
        for (dir, rule) in [(data, "is-data-dir"), (parent, "contains-data-dir")] {
            let before = listing(&root)?;
            let ran = run(&folder.argv(&dir), &root, RUN)?;
            assert_stopped(&ran, "backup.bad_target");
            let refused = ran.event("backup.bad_target").map(|line| &line["rule"]);
            assert_eq!(
                refused.and_then(|rule| rule.as_str()),
                Some(rule),
                "{ran:#?}"
            );
            assert_eq!(listing(&root)?, before, "{} created a file", dir.display());
        }
    }
    Ok(())
}

/// Adds `state-poe1.db` beside the PoE2 file and answers the arguments of a good PoE1 run.
fn poe1_argv(folder: &Folder) -> TestResult<Vec<OsString>> {
    let connection = Connection::open(folder.data.join("state-poe1.db"))?;
    connection.execute_batch(
        "PRAGMA journal_mode = wal;
         CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL) STRICT;
         INSERT INTO t (v) VALUES ('a'), ('b'), ('c');",
    )?;
    let mut argv = folder.argv(&folder.backup);
    *argv.last_mut().ok_or("no --game value")? = "poe1".into();
    Ok(argv)
}

/// Opens `path` as the run lock does (share mode none), so a run beside it finds it held.
fn hold_lock(path: &Path) -> TestResult<std::fs::File> {
    Ok(OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .open(path)?)
}

#[test]
fn a_game_poe1_run_writes_the_poe1_snapshot_passing_integrity_check_and_both_closed_day_files_touches_nothing_under_poe2_and_copies_no_settings()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let argv = poe1_argv(&folder)?;
    folder.add_archive(CLOSED_DAY, b"{\"poe2\":1}\n")?;
    std::fs::write(folder.data.join("settings.json"), b"{}")?;
    let stream = folder
        .data
        .join("archive")
        .join("poe1")
        .join("trade-search");
    std::fs::create_dir_all(&stream)?;
    let days: [(&str, &[u8]); 2] = [
        ("2020-01-02.jsonl", b"{\"n\":1}\n"),
        ("2020-01-03.jsonl", b"{\"n\":2}\n"),
    ];
    for (name, bytes) in days {
        std::fs::write(stream.join(name), bytes)?;
    }
    // A PoE2 copy in flight and a PoE2 snapshot of an earlier run, both to stay as they are.
    let poe2_state = folder.backup.join("poe2").join("state");
    std::fs::create_dir_all(&poe2_state)?;
    std::fs::write(poe2_state.join("state-poe2-2020-01-01.db"), b"old")?;
    std::fs::write(poe2_state.join("state-poe2-2020-01-02.db.tmp"), b"partial")?;
    let poe2_before = listing(&folder.backup.join("poe2"))?;

    let ran = run(&argv, folder.root(), RUN)?;

    assert_eq!(ran.code, Some(0), "{ran:#?}");
    assert_eq!(listing(&folder.backup.join("poe2"))?, poe2_before);
    let names: Vec<PathBuf> = listing(&folder.backup)?
        .into_keys()
        .filter(|path| folder.backup.join(path).is_file() && !path.starts_with("poe2"))
        .collect();
    let snapshots: Vec<&PathBuf> = names
        .iter()
        .filter(|path| path.starts_with(Path::new("poe1").join("state")))
        .collect();
    let [snapshot] = snapshots.as_slice() else {
        return Err(format!("want one snapshot: {names:?}").into());
    };
    let snapshot_name = snapshot.file_name().ok_or("no name")?.to_string_lossy();
    assert!(snapshot_name.starts_with("state-poe1-") && snapshot_name.ends_with(".db"));
    let copy = folder.backup.join(snapshot);
    assert!(integrity_ok(&copy)?);
    let rows: i64 = Connection::open_with_flags(&copy, OpenFlags::SQLITE_OPEN_READ_ONLY)?
        .query_row("SELECT count(*) FROM t", [], |row| row.get(0))?;
    assert_eq!(rows, 3);
    let copies = Path::new("poe1").join("archive").join("trade-search");
    for (name, bytes) in days {
        assert!(std::fs::read(folder.backup.join(&copies).join(name))? == bytes);
    }
    // The lock, the two day files and the snapshot: no settings copy, no lock of PoE2's.
    let lock = Path::new("poe1").join("backup.lock");
    let mut expected = vec![
        lock,
        (*snapshot).clone(),
        copies.join("2020-01-02.jsonl"),
        copies.join("2020-01-03.jsonl"),
    ];
    expected.sort();
    assert_eq!(names, expected);
    Ok(())
}

#[test]
fn while_a_game_poe2_run_holds_backup_lock_a_game_poe1_run_completes_and_a_second_game_poe1_run_beside_one_holding_poe1_backup_lock_exits_2_backup_locked()
-> TestResult {
    let (folder, holder) = Folder::new()?;
    drop(holder);
    let argv = poe1_argv(&folder)?;
    std::fs::create_dir(&folder.backup)?;

    let poe2_lock = hold_lock(&folder.backup.join("backup.lock"))?;
    let beside = run(&argv, folder.root(), RUN)?;
    drop(poe2_lock);
    assert_eq!(beside.code, Some(0), "{beside:#?}");
    assert!(beside.event("backup.state_copied").is_some(), "{beside:#?}");

    let poe1_lock = hold_lock(&folder.backup.join("poe1").join("backup.lock"))?;
    let before = listing(folder.root())?;
    let second = run(&argv, folder.root(), RUN)?;
    drop(poe1_lock);
    assert_stopped(&second, "backup.locked");
    assert_eq!(listing(folder.root())?, before);
    Ok(())
}
