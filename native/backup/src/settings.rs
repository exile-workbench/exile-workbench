//! The settings copy (S9 R12): `settings.json`, when present, is copied to
//! `settings\settings-<day>.json` and renamed only when the copy parses as JSON. One file serves both
//! games, so only the PoE2 run copies it and sweeps its folder (S26 R4).
use crate::args::Game;
use crate::copy::{Copier, CopyError};
use ew_backup::clock::Clock;
use ew_backup::fs::{Fs, FsError};
use std::path::{Path, PathBuf};

/// The live settings file `<dataDir>\settings.json`.
pub fn source(data_dir: &Path) -> PathBuf {
    data_dir.join("settings.json")
}

/// The settings copies `<backup-dir>\settings`.
pub fn dest_dir(backup_dir: &Path) -> PathBuf {
    backup_dir.join("settings")
}

/// True when a run of `game` copies the settings.
pub fn copied_by(game: Game) -> bool {
    match game {
        Game::Poe1 => false,
        Game::Poe2 => true,
    }
}

/// The size of the `settings.json` a run of `game` copies, `None` when it copies none or none is there.
pub fn present(fs: &impl Fs, data_dir: &Path, game: Game) -> Result<Option<u64>, FsError> {
    if !copied_by(game) {
        return Ok(None);
    }
    Ok(fs
        .stat(&source(data_dir))?
        .filter(|meta| !meta.is_dir)
        .map(|meta| meta.len))
}

/// Copies `settings.json` of `size` bytes to the day's copy, parsing the copy before it gets its
/// name. Answers the bytes copied.
pub fn copy<F: Fs, C: Clock>(
    copier: &mut Copier<'_, F, C>,
    data_dir: &Path,
    backup_dir: &Path,
    day: &str,
    size: u64,
) -> Result<u64, CopyError> {
    let folder = dest_dir(backup_dir);
    copier.mkdirp(&folder)?;
    let dest = folder.join(format!("settings-{day}.json"));
    copier.copy_through_tmp(&source(data_dir), &dest, size, |copier, tmp, copied| {
        let bytes = copier.read_all(tmp, copied.copy_bytes)?;
        serde_json::from_slice::<serde_json::Value>(&bytes)
            .map(drop)
            .map_err(|error| CopyError::Rejected(format!("not JSON: {error}")))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::harness::{World, backup, data};
    use std::error::Error;

    #[test]
    fn settings_json_is_copied_byte_equal_to_its_day_file_and_an_absent_settings_json_is_no_failure()
    -> Result<(), Box<dyn Error>> {
        let day_copy = dest_dir(&backup()).join("settings-2026-10-30.json");
        let bytes = br#"{"store":{"durableFull":false}}"#.to_vec();
        let world = World::new();
        world.fs.add_file(&source(&data()), bytes.clone());
        let ran = world.run()?;
        assert_eq!(ran.outcome.exit, 0);
        assert_eq!(world.fs.file(&day_copy), Some(bytes));
        assert_eq!(ran.stdout.last().map(String::as_str), Some("progress 3/3"));

        let absent = World::new();
        let ran = absent.run()?;
        assert_eq!(ran.outcome.exit, 0);
        assert_eq!(absent.fs.file(&day_copy), None);
        assert_eq!(ran.stdout.last().map(String::as_str), Some("progress 2/2"));

        // A copy that does not parse keeps no name.
        let broken = World::new();
        broken.fs.add_file(&source(&data()), b"{not json".to_vec());
        let ran = broken.run()?;
        assert_eq!(ran.outcome.exit, 1);
        assert_eq!(broken.fs.file(&day_copy), None);
        Ok(())
    }
}
