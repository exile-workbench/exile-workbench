//! Tests of the operator's `--no-cap` run (S9 R38): every closed file in R38's order, `deferred` 0,
//! `backup.done` naming the run uncapped, and the daily run's line unchanged.
use super::harness::{MIB, Ran, World, argv_for, backup, copy_of, data, progress};
use super::*;
use crate::state::with_suffix;
use ew_backup::hash::sha256_hex;
use std::error::Error;

/// 15 MiB of 1 MiB closed files, 12 archive (two streams over six days) and 3 vision, and the
/// copy paths in R38's order: archive by day then stream, then vision by name.
fn fifteen_mib(world: &World) -> Vec<PathBuf> {
    let mut archive_copies = Vec::new();
    for (salt, day) in (1u8..).zip(1..=6) {
        let day = format!("2026-10-{day:02}");
        for (stream, offset) in [("ninja", 0u8), ("trade2-fetch", 100)] {
            world.add_archive(stream, &day, vec![salt + offset; MIB]);
            archive_copies.push(copy_of(stream, &day));
        }
    }
    let mut images = Vec::new();
    for salt in 200u8..203 {
        let bytes = vec![salt; MIB];
        let name = format!("{}.png", sha256_hex(&bytes));
        world
            .fs
            .add_file(&vision::source_dir(&data(), Game::Poe2).join(&name), bytes);
        images.push(vision::dest_dir(&backup(), Game::Poe2).join(name));
    }
    images.sort();
    archive_copies.into_iter().chain(images).collect()
}

/// The archive and vision `.tmp` files a run opened for writing, in order, from `from` on.
fn tmp_writes(journal: &[String], from: usize) -> Vec<String> {
    journal
        .iter()
        .skip(from)
        .filter_map(|entry| entry.strip_prefix("fs.write_new "))
        .filter(|path| !path.contains(r"\state\"))
        .map(str::to_string)
        .collect()
}

fn uncapped_argv() -> Vec<String> {
    let mut argv = argv_for(&backup());
    argv.push("--no-cap".into());
    argv
}

fn done_line(ran: &Ran) -> Result<&Value, Box<dyn Error>> {
    Ok(ran
        .stderr
        .iter()
        .find(|line| line["event"] == "backup.done")
        .ok_or("no backup.done")?)
}

#[test]
fn no_cap_over_15_mib_with_a_10_mib_cap_copies_all_15_in_r38_order_defers_none_and_its_done_line_says_uncapped()
-> Result<(), Box<dyn Error>> {
    let world = World::new();
    let copies = fifteen_mib(&world);
    let ran = world.run_with(&uncapped_argv(), 10 * MIB as u64)?;
    assert_eq!(ran.outcome.exit, 0);
    assert_eq!((ran.outcome.copied, ran.outcome.deferred), (15, 0));
    assert!(copies.iter().all(|copy| world.fs.file(copy).is_some()));
    let order: Vec<String> = copies
        .iter()
        .map(|copy| format!("{}.tmp", copy.display()))
        .collect();
    assert_eq!(tmp_writes(&ran.journal, 0), order);
    assert!(!ran.events().iter().any(|event| event == "backup.deferred"));
    assert_eq!(ran.stdout, progress(17));
    assert_eq!(done_line(&ran)?["uncapped"], true);
    Ok(())
}

#[test]
fn a_run_without_no_cap_defers_over_the_cap_and_has_no_uncapped_member_on_its_done_line()
-> Result<(), Box<dyn Error>> {
    let world = World::new();
    fifteen_mib(&world);
    let ran = world.run_with(&argv_for(&backup()), 10 * MIB as u64)?;
    assert_eq!((ran.outcome.copied, ran.outcome.deferred), (10, 5));
    assert_eq!(done_line(&ran)?.get("uncapped"), None);
    Ok(())
}

#[test]
fn an_uncapped_run_with_one_failing_file_mid_run_reports_it_copies_the_rest_and_a_second_run_copies_none_of_the_finished_files_again()
-> Result<(), Box<dyn Error>> {
    let world = World::new();
    let copies = fifteen_mib(&world);
    let broken = copies.get(5).ok_or("no sixth file")?.clone();
    world.fs.corrupt_writes_to(&with_suffix(&broken, ".tmp"));
    let broken_source = archive::source_root(&data(), Game::Poe2)
        .join("trade2-fetch")
        .join("2026-10-03.jsonl");

    let first = world.run_with(&uncapped_argv(), 10 * MIB as u64)?;
    assert_eq!(first.outcome.exit, 1);
    assert_eq!(
        first.outcome.failed,
        vec![broken_source.display().to_string()]
    );
    assert_eq!((first.outcome.copied, first.outcome.deferred), (14, 0));
    assert_eq!(world.fs.file(&broken), None);
    assert!(
        copies
            .iter()
            .filter(|copy| **copy != broken)
            .all(|copy| world.fs.file(copy).is_some())
    );

    let from = first.journal.len();
    let second = world.run_with(&uncapped_argv(), 10 * MIB as u64)?;
    assert_eq!((second.outcome.skipped, second.outcome.deferred), (14, 0));
    assert_eq!(
        tmp_writes(&second.journal, from),
        vec![format!("{}.tmp", broken.display())]
    );
    Ok(())
}

/// The `state-poe2.db` of [`World`]: 5 bytes, no WAL.
const STATE: u64 = 5;

fn with_free(world: &mut World, free: u64) {
    world.platform = world.platform.clone().with_free_bytes(Ok(free));
}

#[test]
fn an_uncapped_run_on_a_volume_one_byte_short_of_snapshot_plus_listed_files_plus_64_mib_exits_2_backup_full_naming_free_and_need_before_any_copy()
-> Result<(), Box<dyn Error>> {
    let mut world = World::new();
    fifteen_mib(&world);
    let need = STATE + 15 * MIB as u64 + crate::preflight::FLOOR_BYTES;
    with_free(&mut world, need - 1);
    let ran = world.run_with(&uncapped_argv(), DEFAULT_CAP)?;
    assert_eq!(ran.outcome.exit, 2);
    assert_eq!(ran.outcome.reason, Some("backup.full"));
    let last = ran.stderr.last().ok_or("no line")?;
    assert_eq!(
        (last["free"].as_u64(), last["need"].as_u64()),
        (Some(need - 1), Some(need))
    );
    assert!(ran.stdout.is_empty());
    assert_eq!(world.fs.list_files_deep(&backup())?, Vec::<PathBuf>::new());
    assert!(!ran.journal.iter().any(|entry| entry.starts_with("sqlite.")));

    with_free(&mut world, need);
    let ran = world.run_with(&uncapped_argv(), DEFAULT_CAP)?;
    assert_eq!((ran.outcome.exit, ran.outcome.copied), (0, 15));
    Ok(())
}

#[test]
fn a_resumed_uncapped_run_counts_only_the_files_left_and_passes_on_a_nearly_full_volume()
-> Result<(), Box<dyn Error>> {
    let mut world = World::new();
    fifteen_mib(&world);
    let capped = world.run_with(&argv_for(&backup()), 10 * MIB as u64)?;
    assert_eq!((capped.outcome.copied, capped.outcome.deferred), (10, 5));
    let need = STATE + 5 * MIB as u64 + crate::preflight::FLOOR_BYTES;
    with_free(&mut world, need);
    let ran = world.run_with(&uncapped_argv(), DEFAULT_CAP)?;
    assert_eq!(ran.outcome.exit, 0);
    assert_eq!((ran.outcome.copied, ran.outcome.skipped), (5, 10));
    Ok(())
}

#[test]
fn a_capped_run_short_of_room_for_its_copies_but_not_the_snapshot_writes_the_snapshot_runs_retention_defers_every_file_warns_backup_full_and_exits_1()
-> Result<(), Box<dyn Error>> {
    let mut world = World::new();
    fifteen_mib(&world);
    let old =
        |day: u8| state::dir(&backup(), Game::Poe2).join(format!("state-poe2-2026-10-0{day}.db"));
    for day in 1..=8 {
        world.fs.add_file(&old(day), b"old".to_vec());
    }
    // 9.5 MiB: the tenth 1 MiB file starts at 9 MiB, so this run would copy 10 MiB.
    let cap = 10 * MIB as u64 - MIB as u64 / 2;
    let need = STATE + 10 * MIB as u64 + crate::preflight::FLOOR_BYTES;
    with_free(&mut world, need - 1);
    let ran = world.run_with(&argv_for(&backup()), cap)?;
    assert_eq!((ran.outcome.exit, ran.outcome.reason), (1, None));
    assert_eq!((ran.outcome.copied, ran.outcome.deferred), (0, 15));
    assert!(ran.outcome.failed.is_empty());
    let full = ran
        .stderr
        .iter()
        .find(|line| line["event"] == "backup.full")
        .ok_or("no backup.full line")?;
    assert_eq!(full["level"], 40);
    assert_eq!(
        (full["free"].as_u64(), full["need"].as_u64()),
        (Some(need - 1), Some(need))
    );
    let today = state::dir(&backup(), Game::Poe2).join(state::day_file(Game::Poe2, "2026-10-30"));
    assert!(world.fs.file(&today).is_some(), "the snapshot is written");
    assert_eq!(world.fs.file(&old(2)), None, "retention ran");
    assert_eq!(ran.stdout, progress(2));
    assert_eq!(done_line(&ran)?["exit"], 1);

    with_free(&mut world, need);
    let ran = world.run_with(&argv_for(&backup()), cap)?;
    assert_eq!(ran.outcome.exit, 0);
    assert_eq!((ran.outcome.copied, ran.outcome.deferred), (10, 5));
    Ok(())
}

#[test]
fn the_room_check_counts_the_poe2_settings_copy() -> Result<(), Box<dyn Error>> {
    let mut world = World::new();
    let mut settings = vec![b' '; 1000];
    settings[0] = b'{';
    settings[999] = b'}';
    world
        .fs
        .add_file(&settings::source(&data()), settings.clone());
    let need = STATE + settings.len() as u64 + crate::preflight::FLOOR_BYTES;
    with_free(&mut world, need - 1);
    let ran = world.run_with(&uncapped_argv(), DEFAULT_CAP)?;
    assert_eq!(
        (ran.outcome.exit, ran.outcome.reason),
        (2, Some("backup.full"))
    );
    let last = ran.stderr.last().ok_or("no line")?;
    assert_eq!(last["need"].as_u64(), Some(need));

    with_free(&mut world, need);
    assert_eq!(
        world.run_with(&uncapped_argv(), DEFAULT_CAP)?.outcome.exit,
        0
    );
    Ok(())
}

#[test]
fn a_capped_run_with_nothing_left_to_copy_passes_on_a_volume_holding_only_the_snapshot_and_the_floor()
-> Result<(), Box<dyn Error>> {
    let mut world = World::new();
    fifteen_mib(&world);
    assert_eq!(
        world.run_with(&uncapped_argv(), DEFAULT_CAP)?.outcome.exit,
        0
    );
    with_free(&mut world, STATE + crate::preflight::FLOOR_BYTES);
    let ran = world.run()?;
    assert_eq!(ran.outcome.exit, 0);
    assert_eq!((ran.outcome.copied, ran.outcome.skipped), (0, 15));
    Ok(())
}
