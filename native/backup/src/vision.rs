//! The vision copies (S9 R11): each `vision\<game>\<sha256>.png` with no copy is copied and its
//! sha256 checked against its name. A missing folder is no failure.
use crate::archive::list_or_empty;
use crate::args::Game;
use crate::copy::{Job, Kind, Problem};
use ew_backup::fs::Fs;
use std::path::{Path, PathBuf};

/// The image folder `<dataDir>\vision\<game>`.
pub fn source_dir(data_dir: &Path, game: Game) -> PathBuf {
    data_dir.join("vision").join(game.folder())
}

/// The image copies `<backup-dir>\<game>\vision`.
pub fn dest_dir(backup_dir: &Path, game: Game) -> PathBuf {
    backup_dir.join(game.folder()).join("vision")
}

/// What the vision listing found.
#[derive(Debug, Default)]
pub struct Plan {
    /// Images with no copy, by name.
    pub jobs: Vec<Job>,
    /// Images that have a copy.
    pub skipped: u32,
    /// Paths that could not be listed or judged.
    pub problems: Vec<Problem>,
}

/// Lists the images that have no copy yet. Each job expects the sha256 its name holds.
pub fn plan(fs: &impl Fs, data_dir: &Path, backup_dir: &Path, game: Game) -> Plan {
    let mut plan = Plan::default();
    let source = source_dir(data_dir, game);
    let entries = match list_or_empty(fs, &source) {
        Ok(entries) => entries,
        Err(error) => {
            plan.problems.push(Problem::new(&source, error.to_string()));
            return plan;
        }
    };
    for entry in entries.iter().filter(|entry| !entry.meta.is_dir) {
        let (Some(name), Some(stem)) = (entry.path.file_name(), entry.path.file_stem()) else {
            continue;
        };
        if entry.path.extension().is_none_or(|ext| ext != "png") {
            continue;
        }
        let dest = dest_dir(backup_dir, game).join(name);
        match fs.stat(&dest) {
            Ok(Some(_)) => plan.skipped += 1,
            Ok(None) => plan.jobs.push(Job {
                kind: Kind::Vision,
                source: entry.path.clone(),
                dest,
                bytes: entry.meta.len,
                sha256: Some(stem.to_string_lossy().to_lowercase()),
            }),
            Err(error) => plan.problems.push(Problem::new(&dest, error.to_string())),
        }
    }
    plan
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::harness::{World, backup, data};
    use ew_backup::hash::sha256_hex;
    use std::error::Error;

    #[test]
    fn of_two_images_the_one_whose_bytes_match_its_name_is_copied_and_the_other_is_counted_failed_and_absent()
    -> Result<(), Box<dyn Error>> {
        let world = World::new();
        let good = b"good image".to_vec();
        let good_name = format!("{}.png", sha256_hex(&good));
        let bad_name = format!("{}.png", sha256_hex(b"what the name claims"));
        world.fs.add_file(
            &source_dir(&data(), Game::Poe2).join(&good_name),
            good.clone(),
        );
        let bad_source = source_dir(&data(), Game::Poe2).join(&bad_name);
        world.fs.add_file(&bad_source, b"other bytes".to_vec());

        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 1);
        assert_eq!(ran.outcome.failed, vec![bad_source.display().to_string()]);
        let copies = dest_dir(&backup(), Game::Poe2);
        assert_eq!(world.fs.file(&copies.join(&good_name)), Some(good));
        assert_eq!(world.fs.file(&copies.join(&bad_name)), None);
        assert_eq!(world.fs.file(&copies.join(format!("{bad_name}.tmp"))), None);
        assert_eq!(ran.stdout.last().map(String::as_str), Some("progress 4/4"));
        Ok(())
    }
}
