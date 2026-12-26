//! Retention (S9 R13): after a passing snapshot, `state-<game>-<day>.db` files outside the 7 newest
//! days go, except the oldest of each UTC month and the day just copied. Nothing else is removed:
//! not `.bad-*` files, not archive, vision or settings copies.
use crate::archive::list_or_empty;
use crate::args::Game;
use crate::output::{Event, Output};
use crate::state::{self, day_file, is_day};
use ew_backup::clock::Clock;
use ew_backup::fs::Fs;
use serde_json::json;
use std::collections::BTreeSet;
use std::io::Write;
use std::path::Path;

/// The newest days kept.
const NEWEST: usize = 7;

/// The days of `days` retention keeps: the 7 newest, the oldest of each month, and `today`.
pub fn keep(days: &[String], today: &str) -> BTreeSet<String> {
    let all: BTreeSet<&str> = days.iter().map(String::as_str).collect();
    let mut kept: BTreeSet<String> = all
        .iter()
        .rev()
        .take(NEWEST)
        .map(|day| (*day).to_string())
        .collect();
    let mut months = BTreeSet::new();
    for day in &all {
        if months.insert(day.get(..7).unwrap_or(day)) {
            kept.insert((*day).to_string());
        }
    }
    kept.insert(today.to_string());
    kept
}

/// Removes the snapshots retention does not keep and logs `backup.retention`. A failure is logged
/// and leaves the file: it never fails the run.
pub fn run(
    fs: &impl Fs,
    out: &mut Output<impl Write, impl Write, impl Clock>,
    backup_dir: &Path,
    game: Game,
    today: &str,
) {
    let folder = state::dir(backup_dir, game);
    let prefix = format!("state-{}-", game.folder());
    let entries = match list_or_empty(fs, &folder) {
        Ok(entries) => entries,
        Err(error) => {
            out.warn(Event::RetentionFailed, &[("why", json!(error.to_string()))]);
            return;
        }
    };
    let snapshots: Vec<(String, &Path)> = entries
        .iter()
        .filter(|entry| !entry.meta.is_dir)
        .filter_map(|entry| {
            let name = entry.path.file_name()?.to_str()?;
            let day = name.strip_prefix(&prefix)?.strip_suffix(".db")?;
            (is_day(day) && name == day_file(game, day))
                .then(|| (day.to_string(), entry.path.as_path()))
        })
        .collect();
    let days: Vec<String> = snapshots.iter().map(|(day, _)| day.clone()).collect();
    let kept = keep(&days, today);
    let mut removed = 0u64;
    for (day, path) in snapshots.iter().filter(|(day, _)| !kept.contains(day)) {
        match fs.remove(path) {
            Ok(()) => removed += 1,
            Err(error) => out.warn(
                Event::RetentionFailed,
                &[("day", json!(day)), ("why", json!(error.to_string()))],
            ),
        }
    }
    out.info(
        Event::Retention,
        &[("removed", json!(removed)), ("kept", json!(kept.len()))],
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::dest_root;
    use crate::run::harness::{DAY_MS, World, backup};
    use crate::state::utc_day;
    use std::error::Error;

    /// 2026-10-01T12:00Z.
    const OCT_1: i64 = 1_790_812_800_000 + 12 * 3_600_000;

    #[test]
    fn of_40_daily_snapshots_over_two_utc_months_the_7_newest_and_the_oldest_of_each_month_remain_with_every_bad_file_and_archive_copy()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let folder = state::dir(&backup(), Game::Poe2);
        let days: Vec<String> = (0..40).map(|n| utc_day(OCT_1 + n * DAY_MS)).collect();
        assert_eq!(days.first().map(String::as_str), Some("2026-10-01"));
        assert_eq!(days.last().map(String::as_str), Some("2026-11-09"));
        for day in &days {
            world.fs.add_file(
                &folder.join(day_file(Game::Poe2, day)),
                day.clone().into_bytes(),
            );
        }
        let bad = folder.join("state-poe2-2026-10-05.db.bad-1791720000000");
        world.fs.add_file(&bad, b"bad".to_vec());
        let archive_copy = dest_root(&backup(), Game::Poe2)
            .join("trade2-fetch")
            .join("2026-10-02.jsonl");
        world.fs.add_file(&archive_copy, b"line\n".to_vec());
        let settings_copy = backup().join("settings").join("settings-2026-10-03.json");
        world.fs.add_file(&settings_copy, b"{}".to_vec());
        world.clock.set_wall_ms(OCT_1 + 39 * DAY_MS);

        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 0);
        let remaining: Vec<String> = days
            .iter()
            .filter(|day| {
                world
                    .fs
                    .file(&folder.join(day_file(Game::Poe2, day)))
                    .is_some()
            })
            .cloned()
            .collect();
        let mut expected = vec!["2026-10-01".to_string(), "2026-11-01".to_string()];
        expected.extend((3..=9).map(|day| format!("2026-11-{day:02}")));
        assert_eq!(remaining, expected);
        assert!(world.fs.file(&bad).is_some());
        assert!(world.fs.file(&archive_copy).is_some());
        assert!(world.fs.file(&settings_copy).is_some());
        Ok(())
    }

    #[test]
    fn the_day_just_copied_is_kept_even_when_seven_newer_names_exist() {
        let days: Vec<String> = (1..=9).map(|day| format!("2026-11-{day:02}")).collect();
        let kept = keep(&days, "2026-10-15");
        assert!(kept.contains("2026-10-15"));
        assert!(kept.contains("2026-11-01"));
        assert!(!kept.contains("2026-11-02"));
    }
}
